<?php

declare(strict_types=1);

namespace Tests\Feature\Accounts;

use App\Hooks\LimitPropertiesPerOwner;
use App\Models\ConsentRecord;
use App\Models\Event;
use App\Models\Property;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Sleep;
use Illuminate\Testing\TestResponse;
use Tests\Feature\FailingStatements;
use Tests\TestCase;

/**
 * A signed-in user manages their own properties through strapi-php's content API: creates one
 * (and is shown its key in that answer), renames it, reads its key on purpose and removes it. No
 * one else, signed in or not, reads, renames, removes or reads the key of it, and every refusal of
 * another's property is the answer for a missing one. An account holds at most
 * LimitPropertiesPerOwner::MAX properties, and no body names the owner or the key.
 */
final class PropertyManagementTest extends TestCase
{
    use FailingStatements;
    use RefreshDatabase;

    private const MISSING = 'nosuchproperty0000000003';

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
    }

    private function signIn(string $name): string
    {
        $user = User::factory()->create(['username' => $name, 'email' => $name.'@example.com', 'provider' => 'local', 'confirmed' => true, 'blocked' => false]);
        $user->assignRole('authenticated');
        $response = $this->as(null)->postJson('/api/auth/local', ['identifier' => $name.'@example.com', 'password' => 'password']);
        $response->assertOk();

        return (string) $response->json('jwt');
    }

    /** @param array<string, mixed> $data */
    private function create(?string $token, array $data = []): TestResponse
    {
        return $this->as($token)->postJson('/api/properties', ['data' => $data + ['name' => 'Shop', 'domain' => 'shop.example.com', 'allowedOrigins' => [['origin' => 'https://shop.example.com']]]]);
    }

    /**
     * The caller of the next request alone: the app's guards keep the user they resolved between
     * this test's requests, as no server process would, so they are forgotten first.
     */
    private function as(?string $token): self
    {
        $this->app['auth']->forgetGuards();

        return $token === null ? $this->withoutToken() : $this->withToken($token);
    }

    /** @return array{0: string, 1: string, 2: string} the owner's token, the property's document id and its key */
    private function owned(): array
    {
        $token = $this->signIn('alice');
        $created = $this->create($token)->assertCreated();

        return [$token, (string) $created->json('data.documentId'), (string) $created->json('data.ingestKey')];
    }

    public function test_the_owner_creates_renames_reads_the_key_of_and_removes_a_property(): void
    {
        [$token, $id, $key] = $this->owned();
        $this->assertMatchesRegularExpression('/\Apk_[A-Za-z0-9]{32,61}\z/', $key);

        $this->as($token)->putJson('/api/properties/'.$id, ['data' => ['name' => 'Shop, renamed']])
            ->assertOk()->assertJsonPath('data.name', 'Shop, renamed');
        $this->as($token)->getJson('/api/properties/'.$id.'?fields[0]=ingestKey')
            ->assertOk()->assertJsonPath('data.ingestKey', $key);

        $this->as($token)->deleteJson('/api/properties/'.$id)->assertNoContent();
        $this->assertSame(0, Property::query()->count());
    }

    /** Two events and a consent record of the property with $documentId, as ingestion stores them. */
    private function received(string $documentId): void
    {
        $property = Property::query()->where('document_id', $documentId)->sole();
        foreach (['a', 'b'] as $index => $event) {
            Event::query()->create([
                'name' => 'page_view',
                'dedupe_key' => hash('sha256', $documentId.$event),
                'occurred_at' => Carbon::now()->subMinutes($index),
                'property_id' => $property->getKey(),
            ]);
        }
        ConsentRecord::query()->create([
            'subject_id' => 'subject-'.$documentId,
            'policy_version' => '1',
            'recorded_at' => Carbon::now(),
            'property_id' => $property->getKey(),
        ]);
    }

    /** @return array{0: int, 1: int} the events and consent records of the property with $documentId */
    private function heldBy(string $documentId): array
    {
        $property = Property::query()->where('document_id', $documentId)->first();
        $id = $property?->getKey() ?? 0;

        return [Event::query()->where('property_id', $id)->count(), ConsentRecord::query()->where('property_id', $id)->count()];
    }

    public function test_removing_a_property_removes_its_events_and_consent_records_and_no_others(): void
    {
        [$token, $id] = $this->owned();
        $other = (string) $this->create($this->signIn('bob'), ['name' => 'Other'])->assertCreated()->json('data.documentId');
        $this->received($id);
        $this->received($other);

        $this->as($token)->deleteJson('/api/properties/'.$id)->assertNoContent();

        $this->assertSame([[$other], 2, 1], [Property::query()->pluck('document_id')->all(), Event::query()->count(), ConsentRecord::query()->count()]);
        $this->assertSame([2, 1], $this->heldBy($other));
    }

    public function test_another_account_cannot_remove_a_property_with_its_events(): void
    {
        [, $id] = $this->owned();
        $this->received($id);

        $this->as($this->signIn('mallory'))->deleteJson('/api/properties/'.$id)->assertNoContent();
        $this->as(null)->deleteJson('/api/properties/'.$id)->assertForbidden();

        $this->assertSame([2, 1], $this->heldBy($id));
    }

    public function test_deleting_the_account_removes_its_properties_with_their_events_and_consent_records(): void
    {
        [$token, $id] = $this->owned();
        $other = (string) $this->create($this->signIn('bob'), ['name' => 'Other'])->assertCreated()->json('data.documentId');
        $this->received($id);
        $this->received($other);

        $this->as($token)->deleteJson('/api/users/me', ['password' => 'password'])->assertOk();

        $this->assertSame([$other], Property::query()->pluck('document_id')->all());
        $this->assertSame([2, 1], [Event::query()->count(), ConsentRecord::query()->count()]);
        $this->assertSame([2, 1], $this->heldBy($other));
    }

    public function test_another_account_reads_renames_removes_and_reads_the_key_of_nothing(): void
    {
        [, $id, $key] = $this->owned();
        $mallory = $this->signIn('mallory');
        $missing = [
            'read' => $this->as($mallory)->getJson('/api/properties/'.self::MISSING),
            'key' => $this->as($mallory)->getJson('/api/properties/'.self::MISSING.'?fields[0]=ingestKey'),
            'rename' => $this->as($mallory)->putJson('/api/properties/'.self::MISSING, ['data' => ['name' => 'Mine now']]),
        ];
        $theirs = [
            'read' => $this->as($mallory)->getJson('/api/properties/'.$id),
            'key' => $this->as($mallory)->getJson('/api/properties/'.$id.'?fields[0]=ingestKey'),
            'rename' => $this->as($mallory)->putJson('/api/properties/'.$id, ['data' => ['name' => 'Mine now']]),
        ];
        foreach ($theirs as $action => $answer) {
            $this->assertSame(404, $answer->status(), $action);
            $this->assertSame($missing[$action]->json(), $answer->json(), $action);
            $this->assertStringNotContainsString($key, $answer->getContent() ?: '', $action);
        }
        // camis answers a delete of a row the caller cannot see as one of nothing: 204, and nothing goes.
        $this->as($mallory)->deleteJson('/api/properties/'.$id)->assertNoContent();

        $listed = $this->as($mallory)->getJson('/api/properties?fields[0]=ingestKey&filters[ingestKey][$eq]='.$key)->assertOk();
        $this->assertSame([], $listed->json('data'));
        $this->assertSame([[$id, 'Shop', $key]], Property::query()->get()->map(fn (Property $property) => [$property->document_id, $property->name, $property->ingest_key])->all());
    }

    public function test_a_guest_reads_renames_removes_and_lists_nothing(): void
    {
        [, $id, $key] = $this->owned();
        $answers = [
            'list' => $this->as(null)->getJson('/api/properties'),
            'read' => $this->as(null)->getJson('/api/properties/'.$id),
            'key' => $this->as(null)->getJson('/api/properties/'.$id.'?fields[0]=ingestKey'),
            'rename' => $this->as(null)->putJson('/api/properties/'.$id, ['data' => ['name' => 'Mine now']]),
            'remove' => $this->as(null)->deleteJson('/api/properties/'.$id),
            'create' => $this->create(null),
        ];
        // A guest holds no grant on Property: every action is 403 before any row is looked at.
        $this->assertSame(
            ['list' => 403, 'read' => 403, 'key' => 403, 'rename' => 403, 'remove' => 403, 'create' => 403],
            array_map(fn (TestResponse $answer) => $answer->status(), $answers),
        );
        foreach ($answers as $action => $answer) {
            $this->assertStringNotContainsString($key, $answer->getContent() ?: '', $action);
        }
        $this->assertSame([[$id, 'Shop', $key]], Property::query()->get()->map(fn (Property $property) => [$property->document_id, $property->name, $property->ingest_key])->all());
    }

    public function test_a_body_naming_the_owner_is_refused_on_create_and_rename(): void
    {
        [$token, $id] = $this->owned();
        $mallory = User::query()->where('username', 'alice')->sole()->getKey() + 1000;
        $this->create($token, ['owner' => $mallory])->assertStatus(400)->assertJsonPath('error.message', 'Invalid key owner');
        $this->as($token)->putJson('/api/properties/'.$id, ['data' => ['owner' => $mallory]])->assertStatus(400);
        $this->assertSame(1, Property::query()->count());
    }

    public function test_a_name_is_required_and_at_most_80_characters(): void
    {
        [$token, $id] = $this->owned();
        $this->as($token)->putJson('/api/properties/'.$id, ['data' => ['name' => str_repeat('é', 80)]])->assertOk();
        $this->as($token)->putJson('/api/properties/'.$id, ['data' => ['name' => str_repeat('é', 81)]])->assertStatus(400);
        $this->as($token)->putJson('/api/properties/'.$id, ['data' => ['name' => '']])->assertStatus(400);
        $this->create($token, ['name' => str_repeat('a', 81)])->assertStatus(400);
        $this->assertSame([str_repeat('é', 80)], Property::query()->pluck('name')->all());
    }

    public function test_a_name_of_blanks_alone_is_refused_on_create_and_rename(): void
    {
        [$token, $id] = $this->owned();
        foreach ([' ', "\t\n\r\f\v", "\u{a0}", "\u{3000}", "\u{2000}\u{200a}", "\u{2028}\u{2029}", "\u{feff}"] as $blank) {
            $this->create($token, ['name' => $blank])->assertStatus(400);
            $this->as($token)->putJson('/api/properties/'.$id, ['data' => ['name' => $blank]])->assertStatus(400);
        }
        $this->as($token)->putJson('/api/properties/'.$id, ['data' => ['name' => " \u{a0}Shop "]])->assertOk();
        $this->assertSame([" \u{a0}Shop "], Property::query()->pluck('name')->all());
    }

    public function test_a_name_with_no_visible_character_is_refused_in_words_on_create_and_rename(): void
    {
        [$token, $id] = $this->owned();
        $invisible = ["\u{200b}", "\u{200b}\u{200c}\u{200d}", "\u{2060}\u{ad}", "\u{3164}", "\u{2800}", "\u{202e}", "\u{e0020}\u{e007f}", " \u{200b}\u{a0} ", "\u{1bca0}", "\u{301}\u{302}", "\u{20dd}", "\u{fffc}"];
        foreach ($invisible as $name) {
            foreach ([$this->create($token, ['name' => $name]), $this->as($token)->putJson('/api/properties/'.$id, ['data' => ['name' => $name]])] as $answer) {
                $answer->assertStatus(400)
                    ->assertJsonPath('error.name', 'ValidationError')
                    ->assertJsonPath('error.message', 'name must hold a visible character')
                    ->assertJsonPath('error.details.errors.0.path', ['name'])
                    ->assertJsonPath('error.details.errors.0.message', 'name must hold a visible character');
            }
        }
        $this->assertSame(1, Property::query()->count());
        $this->assertNotSame("\u{200b}", Property::query()->value('name'));
        $this->as($token)->putJson('/api/properties/'.$id, ['data' => ['name' => "a\u{200b}"]])->assertOk();
    }

    public function test_an_account_holds_at_most_the_limit_and_another_account_is_not_held_by_it(): void
    {
        $token = $this->signIn('alice');
        for ($index = 0; $index < LimitPropertiesPerOwner::MAX; $index++) {
            $this->create($token, ['name' => 'Shop '.$index])->assertCreated();
        }
        $this->create($token, ['name' => 'One too many'])
            ->assertStatus(409)
            ->assertJsonPath('error.name', 'ConflictError')
            ->assertJsonPath('error.message', 'An account holds at most '.LimitPropertiesPerOwner::MAX.' properties');
        $this->assertSame(LimitPropertiesPerOwner::MAX, Property::query()->count());

        $this->create($this->signIn('bob'))->assertCreated();
        // Removing one makes room again.
        $first = Property::query()->where('name', 'Shop 0')->sole()->document_id;
        $this->as($token)->deleteJson('/api/properties/'.$first)->assertNoContent();
        $this->create($token, ['name' => 'Room again'])->assertCreated();
    }

    public function test_a_create_waits_for_the_owners_lock_and_is_refused_when_it_stays_held(): void
    {
        $token = $this->signIn('alice');
        $owner = User::query()->where('username', 'alice')->sole()->getKey();
        // Another create of the same owner holding the lock: this one waits for it, in time that
        // passes at once, and is refused when it is not released rather than counting alongside.
        Sleep::fake(syncWithCarbon: true);
        $held = Cache::lock('limit-properties-per-owner:'.$owner, 60);
        $this->assertTrue($held->get());
        $before = now();

        $this->create($token)->assertStatus(503)->assertJsonPath('error.name', 'ServiceUnavailableError');
        $this->assertSame(0, Property::query()->count());
        // It waited for the lock's whole wait, not a moment.
        $this->assertGreaterThanOrEqual(9.0, $before->diffInSeconds(now()));

        // Another owner's lock is not this one's.
        $this->create($this->signIn('bob'))->assertCreated();
        $held->release();
        $this->create($token)->assertCreated();
    }

    public function test_a_failed_count_answers_503_and_logs_neither_the_query_nor_the_owner(): void
    {
        $token = $this->signIn('alice');
        $log = storage_path('logs/laravel.log');
        $before = is_file($log) ? strlen((string) file_get_contents($log)) : 0;
        $this->failStatementsOnTable('properties', self::A_MISSING_TABLE);

        $answer = $this->create($token)->assertStatus(503)->assertJsonPath('error.name', 'ServiceUnavailableError');

        $this->assertAFailedStatementCarried('select', 'properties', 'owner_id');
        $logged = substr(is_file($log) ? (string) file_get_contents($log) : '', $before);
        // The one line logged, and nothing after its words: no message, no bindings.
        $this->assertMatchesRegularExpression('/\A\[[^\]]+\] \w+\.ERROR: LimitPropertiesPerOwner: the database failed \(QueryException\); answered 503 *\n\z/', $logged);
        foreach (['select', 'properties', 'owner_id', 'SQLSTATE'] as $detail) {
            $this->assertStringNotContainsString($detail, $logged);
            $this->assertStringNotContainsString($detail, (string) $answer->getContent());
        }
    }

    public function test_the_limit_is_twenty_five_the_cms_page_size_so_one_page_lists_them_all(): void
    {
        $this->assertSame(25, LimitPropertiesPerOwner::MAX);
    }
}
