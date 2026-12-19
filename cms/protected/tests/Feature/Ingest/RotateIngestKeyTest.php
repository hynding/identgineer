<?php

declare(strict_types=1);

namespace Tests\Feature\Ingest;

use App\Hooks\RotateIngestKey;
use App\Models\Property;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Routing\Route;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\Feature\FailingStatements;
use Tests\TestCase;

/**
 * POST /api/properties/:id/ingest-key on strapi-php, through the whole app: camis' route,
 * credentials, throttle and role check, then the handler (RotateIngestKey). Only the owner replaces
 * a key, the server chooses it, and another user's property answers as a missing one.
 */
final class RotateIngestKeyTest extends TestCase
{
    use FailingStatements;
    use RefreshDatabase;

    private const STRONG_KEY = '/\Apk_[A-Za-z0-9]{32,61}\z/';

    private const CHOSEN = 'pk_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

    private User $me;

    private Property $mine;

    private Property $theirs;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        config(['camis-endpoints.RotateIngestKey.throttle_per_minute' => 1000]);
        $this->me = $this->user();
        $this->mine = $this->property($this->me);
        $this->theirs = $this->property($this->user());
    }

    private function user(): User
    {
        $user = User::factory()->create();
        $user->assignRole('authenticated');

        return $user;
    }

    private function property(User $owner): Property
    {
        return Property::query()->create([
            'name' => 'Shop',
            'domain' => 'shop.example.com',
            'retention_days' => 180,
            'active' => true,
            'owner_id' => $owner->getKey(),
        ])->refresh();
    }

    /** @param array<string, mixed> $body */
    private function rotate(string $documentId, ?User $as, array $body = []): TestResponse
    {
        $headers = ['Accept' => 'application/json'];
        if ($as !== null) {
            $headers['Authorization'] = 'Bearer '.$as->createToken('test', ['*'])->plainTextToken;
        }

        return $this->postJson('/api/properties/'.$documentId.'/ingest-key', $body, $headers);
    }

    private function keyOf(Property $property): string
    {
        return (string) Property::query()->whereKey($property->getKey())->value('ingest_key');
    }

    public function test_gives_the_owner_a_new_strong_key_uncached_and_the_old_one_finds_nothing(): void
    {
        $old = $this->keyOf($this->mine);
        $this->assertMatchesRegularExpression(self::STRONG_KEY, $old);

        $answer = $this->rotate($this->mine->document_id, $this->me);

        $answer->assertOk();
        self::assertStringContainsString('no-store', (string) $answer->headers->get('Cache-Control'));
        $new = (string) $answer->json('data.ingestKey');
        $this->assertMatchesRegularExpression(self::STRONG_KEY, $new);
        $this->assertNotSame($old, $new);
        self::assertSame(['data' => ['propertyId' => $this->mine->document_id, 'ingestKey' => $new]], $answer->json());
        $this->assertSame($new, $this->keyOf($this->mine));
        $this->assertSame(0, Property::query()->where('ingest_key', $old)->count());
    }

    public function test_marks_the_property_updated_as_strapi_does(): void
    {
        $before = (string) Property::query()->whereKey($this->mine->getKey())->value('updated_at');
        Carbon::setTestNow(Carbon::now()->addMinutes(5));

        try {
            $this->rotate($this->mine->document_id, $this->me)->assertOk();
        } finally {
            Carbon::setTestNow();
        }

        $after = (string) Property::query()->whereKey($this->mine->getKey())->value('updated_at');
        $this->assertNotSame($before, $after);
        $this->assertGreaterThan(Carbon::parse($before), Carbon::parse($after));
    }

    public function test_never_takes_a_key_the_client_sends(): void
    {
        $answer = $this->rotate($this->mine->document_id, $this->me, ['data' => ['ingestKey' => self::CHOSEN], 'ingestKey' => self::CHOSEN]);

        $answer->assertOk();
        $this->assertNotSame(self::CHOSEN, $answer->json('data.ingestKey'));
        $this->assertSame(0, Property::query()->where('ingest_key', self::CHOSEN)->count());
    }

    public function test_answers_another_users_property_exactly_as_a_missing_one_and_changes_neither(): void
    {
        $before = $this->keyOf($this->theirs);

        $theirs = $this->rotate($this->theirs->document_id, $this->me);
        $missing = $this->rotate('nosuchproperty0000000003', $this->me);

        $theirs->assertNotFound();
        self::assertSame($missing->getStatusCode(), $theirs->getStatusCode());
        self::assertSame($missing->getContent(), $theirs->getContent());
        self::assertStringContainsString('no-store', (string) $theirs->headers->get('Cache-Control'));
        $this->assertSame($before, $this->keyOf($this->theirs));
    }

    public function test_answers_an_id_that_names_no_property_exactly_as_a_missing_one(): void
    {
        $malformed = $this->rotate('a.b', $this->me);
        $missing = $this->rotate('nosuchproperty0000000003', $this->me);

        $malformed->assertNotFound();
        self::assertSame($missing->getContent(), $malformed->getContent());
    }

    public function test_refuses_a_caller_without_a_session_before_the_handler(): void
    {
        $before = $this->keyOf($this->mine);

        $this->rotate($this->mine->document_id, null)->assertForbidden();

        $this->assertSame($before, $this->keyOf($this->mine));
    }

    public function test_refuses_a_request_without_a_user_such_as_an_api_tokens(): void
    {
        $before = $this->keyOf($this->mine);
        $request = Request::create('/api/properties/'.$this->mine->document_id.'/ingest-key', 'POST');
        $route = new Route('POST', 'api/properties/{id}/ingest-key', []);
        $route->bind($request);
        $route->setParameter('id', $this->mine->document_id);
        $request->setRouteResolver(static fn (): Route => $route);

        $answer = (new RotateIngestKey)->handle($request);

        $this->assertInstanceOf(JsonResponse::class, $answer);
        $this->assertSame(403, $answer->getStatusCode());
        $this->assertSame($before, $this->keyOf($this->mine));
    }

    public function test_answers_503_when_the_database_fails_and_logs_the_class_alone(): void
    {
        $token = $this->me->createToken('test', ['*'])->plainTextToken;
        $log = storage_path('logs/laravel.log');
        $before = is_file($log) ? strlen((string) file_get_contents($log)) : 0;
        $this->failStatementsOnTable('properties', self::A_MISSING_TABLE);

        $answer = $this->postJson('/api/properties/'.$this->mine->document_id.'/ingest-key', [], ['Authorization' => 'Bearer '.$token]);

        $answer->assertStatus(503)->assertJsonPath('error.name', 'ServiceUnavailableError');
        $this->assertAFailedStatementCarried('update', 'properties', 'ingest_key', $this->mine->document_id);
        $logged = substr(is_file($log) ? (string) file_get_contents($log) : '', $before);
        $this->assertStringContainsString('RotateIngestKey: the database failed (', $logged);
        foreach (['properties', 'select', 'update', 'ingest_key', 'pk_', $this->mine->document_id] as $secret) {
            $this->assertStringNotContainsString($secret, Str::lower($logged));
            $this->assertStringNotContainsString($secret, Str::lower((string) $answer->getContent()));
        }
    }
}
