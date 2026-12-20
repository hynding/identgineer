<?php

declare(strict_types=1);

namespace Tests\Feature\Security;

use Database\Seeders\RolePermissionSeeder;
use App\Security\SecurityHeaders;
use Illuminate\Events\Dispatcher;
use Illuminate\Foundation\Http\Events\RequestHandled;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Route;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\TestCase;

/**
 * The headers App\Security\SecurityHeaders puts on every answer of strapi-php, through the whole
 * app: the content API, camis' refusals, Laravel's own (a route that does not exist, a wrong
 * method), the admin panel's pages and redirects, a throttled sign-in and a handler that throws.
 * pnpm contract:live checks the same on a running server (cms/tests/live).
 */
final class ResponseHeadersTest extends TestCase
{
    use RefreshDatabase;

    /** Sent with every answer, whatever it is. */
    private const EVERY_ANSWER = [
        'X-Content-Type-Options' => 'nosniff',
        'Referrer-Policy' => 'no-referrer',
        'Strict-Transport-Security' => 'max-age=63072000',
        'Cross-Origin-Resource-Policy' => 'same-origin',
        'X-Frame-Options' => 'DENY',
        'Permissions-Policy' => 'accelerometer=(), ambient-light-sensor=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()',
    ];

    private const DATA_POLICY = "default-src 'none'; frame-ancestors 'none'";

    private const PAGE_POLICY = "base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        config(['app.debug' => false]);
    }

    /** @return array<string, array{string, string, array<string, string>, string, int}> */
    public static function answers(): array
    {
        return [
            'a content list' => ['GET', '/api/pages', [], self::DATA_POLICY, 200],
            'a route that does not exist' => ['GET', '/api/no-such-route', [], self::DATA_POLICY, 404],
            'a method the route does not take' => ['DELETE', '/api/pages', [], '', 405],
            'a bad token' => ['GET', '/api/users/me', ['Authorization' => 'Bearer not-a-token'], self::DATA_POLICY, 401],
            'no session' => ['GET', '/api/properties', [], self::DATA_POLICY, 403],
            'a page that does not exist' => ['GET', '/no-such-page', [], self::PAGE_POLICY, 404],
            'the admin, signed out' => ['GET', '/admin', [], self::PAGE_POLICY, 302],
            'the admin sign-in page' => ['GET', '/admin/login', [], self::PAGE_POLICY, 200],
        ];
    }

    /** @param array<string, string> $headers */
    #[DataProvider('answers')]
    public function test_every_answer_carries_the_headers(string $method, string $uri, array $headers, string $policy, int $status): void
    {
        $response = $this->call($method, $uri, server: $this->transformHeadersToServerVars($headers));

        $response->assertStatus($status);
        $this->assertHardened($response, $policy);
    }

    public function test_a_malformed_body_is_refused_with_the_headers_and_without_internals(): void
    {
        $response = $this->call('POST', '/api/auth/local', server: ['CONTENT_TYPE' => 'application/json'], content: '{"identifier":');

        $response->assertStatus(400);
        $this->assertHardened($response, self::DATA_POLICY);
        $this->assertNothingInternal($response);
    }

    public function test_a_throttled_sign_in_answers_429_with_retry_after_and_the_headers(): void
    {
        config(['camis.auth_throttle_per_minute' => 1]);
        $signIn = fn (): TestResponse => $this->postJson('/api/auth/local', ['identifier' => 'someone@example.test', 'password' => 'not the password']);

        $signIn()->assertStatus(400);
        $response = $signIn();

        $response->assertStatus(429);
        $this->assertGreaterThan(0, (int) $response->headers->get('Retry-After'));
        $this->assertHardened($response, self::DATA_POLICY);
    }

    public function test_a_handler_that_throws_answers_500_without_internals_and_with_the_headers(): void
    {
        Route::middleware('api')->get('/api/security-headers-probe', static function (): never {
            throw new RuntimeException('SELECT * FROM users in '.__FILE__);
        });

        $response = $this->get('/api/security-headers-probe');

        $response->assertStatus(500);
        $this->assertHardened($response, self::DATA_POLICY);
        $this->assertNothingInternal($response);
    }

    /**
     * A provider that fails while the app boots (a cache store that is not defined, say) is answered
     * by the exception handler outside every middleware; Laravel still announces the answer.
     */
    public function test_every_new_event_dispatcher_is_listened_to_once_even_where_an_old_one_was_freed(): void
    {
        // A dispatcher freed and a new one made: PHP may give the new one the old one's object id,
        // which must not pass for "already listening".
        for ($round = 0; $round < 20; $round++) {
            $events = new Dispatcher;
            SecurityHeaders::listen($events);
            SecurityHeaders::listen($events);
            $this->assertCount(1, $events->getListeners(RequestHandled::class), 'round '.$round);
            unset($events);
            gc_collect_cycles();
        }
    }

    public function test_an_answer_made_outside_the_middleware_gets_the_headers_too(): void
    {
        $request = Request::create('/api/pages');
        $response = new Response('Server Error', 500, ['Content-Type' => 'text/html; charset=UTF-8']);

        event(new RequestHandled($request, $response));

        $this->assertHardened(new TestResponse($response), self::PAGE_POLICY);
    }

    public function test_an_answer_with_a_token_is_never_stored(): void
    {
        $response = $this->postJson('/api/auth/local/register', [
            'username' => 'stored-nowhere',
            'email' => 'stored-nowhere@example.test',
            'password' => 'correct horse battery staple',
        ]);

        $response->assertOk();
        $this->assertArrayHasKey('jwt', $response->json());
        $this->assertSame('no-store, private', $response->headers->get('Cache-Control'));
    }

    public function test_an_answer_the_app_marks_public_keeps_its_cache_control(): void
    {
        Route::get('/security-headers-public', static fn () => response('asset', 200, [
            'Content-Type' => 'text/javascript',
            'Cache-Control' => 'public, max-age=31536000',
        ]));

        $response = $this->get('/security-headers-public');

        $this->assertSame('max-age=31536000, public', $response->headers->get('Cache-Control'));
        $this->assertSame(self::DATA_POLICY, $response->headers->get('Content-Security-Policy'));
    }

    public function test_cors_answers_only_the_origin_it_lists(): void
    {
        $listed = (string) (config('cors.allowed_origins')[0] ?? '');
        $this->assertNotSame('*', $listed);

        $foreign = $this->get('/api/pages', ['Origin' => 'https://evil.example']);
        $preflight = $this->call('OPTIONS', '/api/auth/local', server: $this->transformHeadersToServerVars([
            'Origin' => 'https://evil.example',
            'Access-Control-Request-Method' => 'POST',
        ]));
        $own = $this->get('/api/pages', ['Origin' => $listed]);

        foreach ([$foreign, $preflight] as $refused) {
            foreach (['Access-Control-Allow-Origin', 'Access-Control-Allow-Credentials', 'Access-Control-Allow-Methods', 'Access-Control-Allow-Headers', 'Access-Control-Expose-Headers'] as $name) {
                $this->assertFalse($refused->headers->has($name), $name);
            }
            $this->assertHardened($refused, self::DATA_POLICY);
        }
        $this->assertSame($listed, $own->headers->get('Access-Control-Allow-Origin'));
        $this->assertSame('true', $own->headers->get('Access-Control-Allow-Credentials'));
    }

    /**
     * An answer for every origin (Access-Control-Allow-Origin: *) keeps it, and any origin may load
     * it. Announced as the kernel does: Laravel's CORS, which answers every path here, would name its
     * own origin on a route's answer (the ingestion endpoint is left to camis, IngestEventEndpointTest).
     */
    public function test_an_answer_for_every_origin_keeps_its_wildcard_and_is_open_to_any_origin(): void
    {
        $request = Request::create('/api/anything', server: ['HTTP_ORIGIN' => 'https://any.example']);
        $response = new Response('{}', 200, [
            'Content-Type' => 'application/json',
            'Access-Control-Allow-Origin' => '*',
            'Access-Control-Expose-Headers' => 'Retry-After',
        ]);

        event(new RequestHandled($request, $response));

        $this->assertSame('*', $response->headers->get('Access-Control-Allow-Origin'));
        $this->assertSame('Retry-After', $response->headers->get('Access-Control-Expose-Headers'));
        $this->assertSame('cross-origin', $response->headers->get('Cross-Origin-Resource-Policy'));
        $this->assertSame('nosniff', $response->headers->get('X-Content-Type-Options'));
    }

    /** An answer whose CORS depends on the caller's origin says so to every cache. */
    public function test_an_answer_for_the_callers_origin_varies_by_origin(): void
    {
        $listed = (string) (config('cors.allowed_origins')[0] ?? '');

        $own = $this->get('/api/pages', ['Origin' => $listed]);
        $foreign = $this->get('/api/pages', ['Origin' => 'https://evil.example']);

        $this->assertSame($listed, $own->headers->get('Access-Control-Allow-Origin'));
        foreach ([$own, $foreign] as $answer) {
            $this->assertContains('origin', array_map('trim', explode(',', strtolower(implode(',', $answer->headers->all('Vary'))))));
        }
    }

    public function test_an_x_powered_by_the_app_set_is_dropped(): void
    {
        Route::get('/api/security-headers-powered', static fn () => response('{}', 200, [
            'Content-Type' => 'application/json',
            'X-Powered-By' => 'PHP/8',
        ]));

        $response = $this->get('/api/security-headers-powered');

        $this->assertFalse($response->headers->has('X-Powered-By'));
    }

    private function assertHardened(TestResponse $response, string $policy): void
    {
        foreach (self::EVERY_ANSWER as $name => $value) {
            $this->assertSame($value, $response->headers->get($name), $name);
        }
        $this->assertFalse($response->headers->has('X-Powered-By'));
        $this->assertStringContainsString('no-store', (string) $response->headers->get('Cache-Control'));
        $type = (string) $response->headers->get('Content-Type');
        $expected = str_starts_with($type, 'text/html') ? self::PAGE_POLICY : self::DATA_POLICY;
        $this->assertSame($expected, $response->headers->get('Content-Security-Policy'));
        if ($policy !== '') {
            $this->assertSame($policy, $expected, 'the answer is of the kind expected');
        }
    }

    private function assertNothingInternal(TestResponse $response): void
    {
        $body = (string) $response->getContent();
        foreach (['SELECT', 'Exception', '.php', 'vendor', 'Laravel', 'Illuminate', 'Symfony', 'stack', 'trace', PHP_VERSION] as $internal) {
            $this->assertStringNotContainsStringIgnoringCase($internal, $body);
        }
    }
}
