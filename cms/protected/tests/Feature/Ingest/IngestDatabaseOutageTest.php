<?php

declare(strict_types=1);

namespace Tests\Feature\Ingest;

use App\Http\Controllers\Api\CamisEndpoints;
use App\Http\Middleware\StrapiEndpointCors;
use App\Http\Middleware\StrapiEndpointGuard;
use App\Http\Middleware\StrapiPublicRoute;
use App\Hooks\IngestEvent;
use App\Ingest\IngestDatabaseFailures;
use App\Models\Property;
use App\Models\User;
use App\Support\StrapiError;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Cache\RateLimiter;
use Illuminate\Contracts\Debug\ExceptionHandler;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Testing\TestResponse;
use Tests\Feature\FailingStatements;
use Tests\TestCase;

/**
 * A database outage on the ingestion route with the cache in the database, as .env.example
 * recommends (CACHE_STORE=database): camis' endpoint guard counts the per-address throttle there
 * before the handler runs, and its error envelope answers a QueryException 400, which the SDK takes
 * as final. Here it must be 503, which the SDK retries, and logged without detail.
 */
final class IngestDatabaseOutageTest extends TestCase
{
    use FailingStatements;
    use RefreshDatabase;

    private const ORIGIN = 'https://shop.example.com';

    private const ADDRESS = '203.0.113.88';

    private Property $property;

    protected function setUp(): void
    {
        parent::setUp();
        config(['cache.default' => 'database', 'camis-endpoints.IngestEvent.throttle_per_minute' => 1000, 'ingest.key_rate_per_minute' => 1000]);
        // The limiter is a singleton over the store it was made with: made again over the database.
        $this->app->forgetInstance(RateLimiter::class);
        \Illuminate\Support\Facades\RateLimiter::clearResolvedInstances();
        $owner = User::factory()->create();
        $this->property = Property::query()->create([
            'name' => 'Shop',
            'domain' => 'shop.example.com',
            'retention_days' => 180,
            'active' => true,
            'owner_id' => $owner->getKey(),
        ]);
        $this->property->allowedOrigins()->create(['origin' => self::ORIGIN]);
        $this->property->refresh();
    }

    private static function body(): string
    {
        $now = (int) floor(microtime(true) * 1000);

        return json_encode(['v' => 1, 'sentAt' => $now, 'transport' => 'fetch', 'events' => [['id' => 'AAAAAAAAAAAAAAAAAAAAAA', 'name' => 'page_view', 'at' => $now]]], JSON_THROW_ON_ERROR);
    }

    private function ingest(string $path = '/api/ingest/events'): TestResponse
    {
        $body = self::body();

        return $this->call('POST', $path, [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'CONTENT_LENGTH' => (string) strlen($body),
            'HTTP_ORIGIN' => self::ORIGIN,
            'HTTP_X_IDG_WRITE_KEY' => $this->property->ingest_key,
            'REMOTE_ADDR' => self::ADDRESS,
        ], $body);
    }

    private function logText(): string
    {
        return is_file(storage_path('logs/laravel.log')) ? (string) file_get_contents(storage_path('logs/laravel.log')) : '';
    }

    public function test_the_database_cache_store_counts_the_guards_throttle(): void
    {
        $this->ingest()->assertStatus(202);
        $this->assertGreaterThan(0, DB::table('cache')->where('key', 'like', '%camis-endpoint|IngestEvent|%')->count());
    }

    public function test_a_broken_cache_table_before_the_handler_answers_503_logged_without_detail(): void
    {
        $before = strlen($this->logText());
        $this->failStatementsOnTable('cache', self::A_MISSING_TABLE);
        $answer = $this->ingest()
            ->assertStatus(503)
            ->assertExactJson(['data' => null, 'error' => ['status' => 503, 'name' => 'ServiceUnavailableError', 'message' => 'Service Unavailable', 'details' => []]]);
        $this->assertAFailedStatementCarried('select', 'cache', 'camis-endpoint|IngestEvent|');
        $log = substr($this->logText(), $before);
        $this->assertStringContainsString('IngestEvent', $log);
        foreach (['select', 'cache', self::ADDRESS, (string) $this->property->ingest_key, 'camis-endpoint'] as $secret) {
            $this->assertStringNotContainsString($secret, $log);
            $this->assertStringNotContainsString($secret, (string) $answer->getContent());
        }
    }

    public function test_the_handlers_own_key_counter_answers_503_when_the_cache_fails(): void
    {
        $before = strlen($this->logText());
        $this->failStatementsOnTable('cache', self::A_MISSING_TABLE);
        $body = self::body();
        $request = Request::create('/api/ingest/events', 'POST', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_ORIGIN' => self::ORIGIN, 'HTTP_X_IDG_WRITE_KEY' => $this->property->ingest_key], $body);
        try {
            (new IngestEvent)->handle($request);
            $this->fail('the handler answered');
        } catch (StrapiError $error) {
            $this->assertSame(503, $error->status);
            $this->assertStringNotContainsString('cache', $error->getMessage());
        }
        $this->assertAFailedStatementCarried('select', 'cache', 'ingest-key');
        $log = substr($this->logText(), $before);
        $this->assertStringContainsString('IngestEvent', $log);
        foreach (['select', 'cache', 'ingest-key', (string) $this->property->ingest_key, self::ORIGIN] as $secret) {
            $this->assertStringNotContainsString($secret, $log);
        }
    }

    public function test_the_ingestion_endpoint_answers_503_whatever_path_the_app_gives_it(): void
    {
        // As routes/api.php declares it, under another prefix than Laravel's default api/.
        Route::middleware(['api', StrapiPublicRoute::class])->prefix('v2')->group(function (): void {
            Route::post('/ingest/events', CamisEndpoints::class)->defaults('camis.endpoint', 'IngestEvent')->middleware([StrapiEndpointCors::class, StrapiEndpointGuard::class]);
        });
        $before = strlen($this->logText());
        $this->failStatementsOnTable('cache', self::A_MISSING_TABLE);
        $answer = $this->ingest('/v2/ingest/events')->assertStatus(503)->assertJsonPath('error.name', 'ServiceUnavailableError');
        $this->assertAFailedStatementCarried('select', 'cache', 'camis-endpoint|IngestEvent|');
        $log = substr($this->logText(), $before);
        $this->assertStringContainsString('IngestEvent', $log);
        foreach (['select', 'cache', 'camis-endpoint', self::ADDRESS] as $secret) {
            $this->assertStringNotContainsString($secret, $log);
            $this->assertStringNotContainsString($secret, (string) $answer->getContent());
        }
    }

    public function test_an_exception_handler_that_is_not_laravels_fails_at_boot_when_serving_requests(): void
    {
        $this->expectException(\LogicException::class);
        $this->expectExceptionMessage('IngestDatabaseFailures');
        IngestDatabaseFailures::register($this->createMock(ExceptionHandler::class), servesRequests: true);
    }

    public function test_a_console_handler_such_as_collisions_is_left_alone_as_no_request_reaches_it(): void
    {
        $handler = $this->createMock(ExceptionHandler::class);
        $handler->expects($this->never())->method($this->anything());
        IngestDatabaseFailures::register($handler, servesRequests: false);
    }

    public function test_a_database_failure_on_another_api_route_keeps_camis_answer(): void
    {
        // The public pages list reads the database without a session; only the ingestion route is
        // changed. camis answers a failure it does not list as the database being unavailable (here
        // a statement the database refuses) 400, which the ingestion route answers 503.
        $this->seed(RolePermissionSeeder::class);
        $before = strlen($this->logText());
        $this->failStatementsOnTable('pages', self::A_REFUSED_STATEMENT);
        $answer = $this->getJson('/api/pages?filters[slug][$eq]=a-secret-slug')->assertStatus(400)->assertJsonPath('error.name', 'ValidationError');
        $this->assertAFailedStatementCarried('select', 'pages', 'a-secret-slug');
        foreach (['select', 'pages', 'SQLSTATE', 'a-secret-slug'] as $detail) {
            $this->assertStringNotContainsString($detail, (string) $answer->getContent());
        }
        $this->assertLoggedWithoutDetail(substr($this->logText(), $before));
    }

    /** DatabaseFailureReports' one line: the query's placeholders, not its values or the driver's message. */
    private function assertLoggedWithoutDetail(string $log): void
    {
        $this->assertMatchesRegularExpression('/\A\[[^\]]+\] \w+\.ERROR: DatabaseFailureReports: QueryException on connection "[^"]+", SQLSTATE \w+ \(driver code [^)]+\): select [^\n]*pages[^\n]*\?[^\n]*\n\z/', $log);
        $this->assertStringNotContainsString('a-secret-slug', $log);
        foreach ($this->failedStatements as $error) {
            $this->assertStringNotContainsString((string) $error->getPrevious()?->getMessage(), $log);
        }
    }

    public function test_a_database_unavailable_on_another_api_route_is_camis_503(): void
    {
        $this->seed(RolePermissionSeeder::class);
        $before = strlen($this->logText());
        $this->failStatementsOnTable('pages', self::A_MISSING_TABLE);
        $answer = $this->getJson('/api/pages?filters[slug][$eq]=a-secret-slug')->assertStatus(503)->assertJsonPath('error.name', 'ServiceUnavailableError');
        $this->assertAFailedStatementCarried('select', 'pages', 'a-secret-slug');
        foreach (['select', 'pages', 'SQLSTATE', 'a-secret-slug'] as $detail) {
            $this->assertStringNotContainsString($detail, (string) $answer->getContent());
        }
        $this->assertLoggedWithoutDetail(substr($this->logText(), $before));
    }
}
