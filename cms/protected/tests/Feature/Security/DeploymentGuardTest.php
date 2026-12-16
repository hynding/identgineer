<?php

declare(strict_types=1);

namespace Tests\Feature\Security;

use App\Security\DeploymentGuard;
use App\Security\RefuseUnsafeDeployment;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * In production the app refuses every request, with a plain 503 and a log line naming each setting
 * to fix, while App\Security\DeploymentCheck finds a problem; debug is off whatever APP_DEBUG says,
 * so nothing the refusal or an error answers shows the app's insides. DeploymentGuard runs when the
 * protected AppServiceProvider boots; these tests run it again after changing the settings.
 */
final class DeploymentGuardTest extends TestCase
{
    private string $salt;

    protected function setUp(): void
    {
        parent::setUp();
        RefuseUnsafeDeployment::forgetLoggedRefusal();
        $this->beforeApplicationDestroyed(static fn () => RefuseUnsafeDeployment::forgetLoggedRefusal());
        $this->salt = Str::random(40);
        $this->app['env'] = 'production';
        config([
            'app.env' => 'production',
            'app.debug' => false,
            'app.key' => 'base64:'.base64_encode(random_bytes(32)),
            'camis.api_tokens.salt' => $this->salt,
            'camis.transfer_tokens.salt' => Str::random(40),
            'camis.admin_auth.secret' => Str::random(64),
            'mail.default' => 'sendmail',
            'database.default' => 'sqlite',
            'session.secure' => true,
            'session.http_only' => true,
            'session.same_site' => 'strict',
            'camis.upload.allowed_types' => ['image/png', 'image/jpeg', 'image/webp'],
        ]);
    }

    public function test_a_sound_production_configuration_is_served(): void
    {
        Log::spy();
        DeploymentGuard::boot($this->app);

        $this->get('/up')->assertOk();
        Log::shouldNotHaveReceived('critical');
    }

    public function test_debug_in_production_is_turned_off_and_every_request_refused(): void
    {
        config(['app.debug' => true]);
        Log::spy();
        DeploymentGuard::boot($this->app);

        $this->assertFalse(config('app.debug'));
        foreach (['/up', '/api/pages', '/admin/login', '/no-such-page'] as $uri) {
            $response = $this->get($uri);
            $response->assertStatus(503);
            $this->assertSame('Service Unavailable', $response->getContent());
            $this->assertStringStartsWith('text/plain', (string) $response->headers->get('Content-Type'));
            $this->assertSame('nosniff', $response->headers->get('X-Content-Type-Options'));
            $this->assertSame("default-src 'none'; frame-ancestors 'none'", $response->headers->get('Content-Security-Policy'));
            $this->assertFalse($response->headers->has('Set-Cookie'));
        }
        Log::shouldHaveReceived('critical')
            ->withArgs(static fn (string $message): bool => str_contains($message, 'APP_DEBUG'));
    }

    public function test_the_log_line_names_each_setting_and_no_value(): void
    {
        // A placeholder salt, and a secret too short: a value that is not a secret's is not printed either.
        config(['camis.api_tokens.salt' => 'replace-with-random-salt', 'camis.admin_auth.secret' => substr($this->salt, 0, 20)]);
        $logged = [];
        Log::listen(static function ($event) use (&$logged): void {
            $logged[] = $event->message;
        });
        DeploymentGuard::boot($this->app);

        $this->get('/api/pages')->assertStatus(503);

        $line = implode("\n", $logged);
        $this->assertStringContainsString('API_TOKEN_SALT', $line);
        $this->assertStringContainsString('ADMIN_JWT_SECRET', $line);
        $this->assertStringNotContainsString('replace-with-random-salt', $line);
        $this->assertStringNotContainsString(substr($this->salt, 0, 20), $line);
    }

    public function test_the_refusal_is_logged_once_however_many_requests_are_refused(): void
    {
        // A problem the guard leaves standing, as it does not debug, which it turns off.
        config(['camis.api_tokens.salt' => 'replace-with-random-salt']);
        Log::spy();
        foreach (range(1, 5) as $request) {
            // As every request boots the guard anew, in a process of its own or not.
            DeploymentGuard::boot($this->app);
            $this->get('/api/pages')->assertStatus(503);
        }

        Log::shouldHaveReceived('critical')->once();
    }

    public function test_the_refusal_is_logged_again_once_the_interval_has_passed_or_the_problems_change(): void
    {
        config(['camis.api_tokens.salt' => 'replace-with-random-salt']);
        Log::spy();
        DeploymentGuard::boot($this->app);
        $this->get('/up')->assertStatus(503);
        touch(RefuseUnsafeDeployment::markerPath(), time() - RefuseUnsafeDeployment::LOG_INTERVAL_SECONDS - 1);
        $this->get('/up')->assertStatus(503);
        $this->get('/up')->assertStatus(503);
        config(['camis.transfer_tokens.salt' => 'replace-with-random-salt']);
        DeploymentGuard::boot($this->app);
        $this->get('/up')->assertStatus(503);

        Log::shouldHaveReceived('critical')->times(3);
    }

    public function test_without_a_writable_marker_the_refusal_is_logged_once_per_process(): void
    {
        config(['camis.api_tokens.salt' => 'replace-with-random-salt']);
        mkdir(RefuseUnsafeDeployment::markerPath());
        Log::spy();
        try {
            DeploymentGuard::boot($this->app);
            foreach (range(1, 3) as $request) {
                $this->get('/up')->assertStatus(503);
            }
        } finally {
            rmdir(RefuseUnsafeDeployment::markerPath());
        }

        Log::shouldHaveReceived('critical')->once();
    }

    public function test_a_marker_dated_in_the_future_does_not_silence_the_refusal(): void
    {
        config(['camis.api_tokens.salt' => 'replace-with-random-salt']);
        Log::spy();
        DeploymentGuard::boot($this->app);
        $this->get('/up')->assertStatus(503);
        touch(RefuseUnsafeDeployment::markerPath(), time() + 86400);
        $this->get('/up')->assertStatus(503);
        $this->get('/up')->assertStatus(503);

        Log::shouldHaveReceived('critical')->twice();
    }

    /** @return array<string, array{string|null}> */
    public static function links(): array
    {
        return [
            'a link to a file' => ['kept'],
            'a link to a file holding the digest of the problems' => ['digest'],
            'a link to nothing' => [null],
        ];
    }

    #[DataProvider('links')]
    public function test_a_link_at_the_marker_is_replaced_never_followed_nor_read(?string $target): void
    {
        config(['camis.api_tokens.salt' => 'replace-with-random-salt']);
        DeploymentGuard::boot($this->app);
        $text = $target === 'digest' ? hash('sha256', implode("\n", app(DeploymentGuard::class)->problems())) : $target;
        $file = sys_get_temp_dir().'/marker-target-'.Str::random(12);
        if ($text !== null) {
            file_put_contents($file, $text);
        }
        symlink($file, RefuseUnsafeDeployment::markerPath());
        Log::spy();
        try {
            $this->get('/up')->assertStatus(503);
            $this->get('/up')->assertStatus(503);
            $this->assertFalse(is_link(RefuseUnsafeDeployment::markerPath()));
            $this->assertSame($text, is_file($file) ? file_get_contents($file) : null);
        } finally {
            if (is_link(RefuseUnsafeDeployment::markerPath())) {
                unlink(RefuseUnsafeDeployment::markerPath());
            }
            if (is_file($file)) {
                unlink($file);
            }
        }

        Log::shouldHaveReceived('critical')->once();
    }

    public function test_outside_production_nothing_is_refused(): void
    {
        $this->app['env'] = 'local';
        config(['app.env' => 'local', 'app.debug' => true, 'camis.api_tokens.salt' => null]);
        DeploymentGuard::boot($this->app);

        $this->get('/up')->assertOk();
        $this->assertTrue(config('app.debug'));
    }
}
