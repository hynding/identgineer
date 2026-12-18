<?php

declare(strict_types=1);

namespace Tests\Feature\Ingest;

use App\Models\Property;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * A property's ingest key is the server's, on strapi-php's content API: issued on create
 * (IssueIngestKey), and refused in any body that names it (`writable: false` in camis.json), so no
 * client chooses, changes, clears or probes one.
 */
final class PropertyIngestKeyTest extends TestCase
{
    use RefreshDatabase;

    private const STRONG_KEY = '/\Apk_[A-Za-z0-9]{32,61}\z/';

    private const CHOSEN = 'pk_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
    }

    /** A signed-in owner's bearer token, through the password login. */
    private function signIn(string $name): string
    {
        $user = User::factory()->create(['username' => $name, 'email' => $name.'@example.com', 'provider' => 'local', 'confirmed' => true, 'blocked' => false]);
        $user->assignRole('authenticated');
        // The login is a guest's: a token set by withToken() for an earlier request is not sent.
        $response = $this->withoutToken()->postJson('/api/auth/local', ['identifier' => $name.'@example.com', 'password' => 'password']);
        $response->assertOk();

        return (string) $response->json('jwt');
    }

    /** @param array<string, mixed> $data */
    private function create(string $token, array $data = []): TestResponse
    {
        return $this->withToken($token)->postJson('/api/properties', ['data' => $data + ['name' => 'Shop', 'domain' => 'shop.example.com']]);
    }

    public function test_a_create_without_a_key_succeeds_and_is_issued_a_strong_one(): void
    {
        $response = $this->create($this->signIn('alice'));
        $response->assertCreated();
        $key = (string) $response->json('data.ingestKey');
        $this->assertMatchesRegularExpression(self::STRONG_KEY, $key);
        $this->assertSame($key, Property::query()->sole()->ingest_key);
    }

    public function test_a_key_sent_on_create_is_refused_and_nothing_is_created(): void
    {
        foreach ([self::CHOSEN, null, ''] as $sent) {
            $this->create($this->signIn('alice'.count(User::all())), ['ingestKey' => $sent])
                ->assertStatus(400)
                ->assertJsonPath('error.name', 'ValidationError')
                ->assertJsonPath('error.message', 'Invalid key ingestKey');
        }
        $this->assertSame(0, Property::query()->count());
    }

    public function test_an_update_cannot_change_or_clear_the_key_in_the_body_or_the_query(): void
    {
        $token = $this->signIn('alice');
        $created = $this->create($token);
        $documentId = (string) $created->json('data.documentId');
        $issued = (string) $created->json('data.ingestKey');
        foreach ([self::CHOSEN, null, ''] as $sent) {
            $this->withToken($token)->putJson('/api/properties/'.$documentId, ['data' => ['name' => 'Renamed', 'ingestKey' => $sent]])
                ->assertStatus(400)
                ->assertJsonPath('error.message', 'Invalid key ingestKey');
        }
        $this->withToken($token)->putJson('/api/properties/'.$documentId.'?data[ingestKey]='.self::CHOSEN, ['data' => ['name' => 'Again']])->assertOk();
        $this->withToken($token)->putJson('/api/properties/'.$documentId.'?data[ingestKey]='.self::CHOSEN, [])->assertStatus(400);
        $property = Property::query()->sole();
        $this->assertSame($issued, $property->ingest_key);
        $this->assertSame('Again', $property->name);
    }

    public function test_a_key_cannot_be_probed_through_the_unique_check(): void
    {
        $alice = $this->create($this->signIn('alice'))->assertCreated();
        // Sending Alice's own key on another create answers as any key does: refused, by its name alone.
        $probe = $this->create($this->signIn('mallory'), ['ingestKey' => (string) $alice->json('data.ingestKey')]);
        $guess = $this->create($this->signIn('trudy'), ['ingestKey' => self::CHOSEN]);
        $this->assertSame([$guess->status(), $guess->json()], [$probe->status(), $probe->json()]);
        $this->assertSame(1, Property::query()->count());
    }

    public function test_a_model_save_such_as_the_admin_panels_keeps_the_key_and_the_rest_of_the_change(): void
    {
        $property = Property::query()->create(['name' => 'Shop', 'domain' => 'shop.example.com', 'retention_days' => 180, 'active' => true, 'owner_id' => User::factory()->create()->getKey()]);
        $issued = $property->ingest_key;
        foreach ([self::CHOSEN, null, ''] as $sent) {
            $property->fill(['name' => 'Renamed '.(string) $sent, 'ingest_key' => $sent])->save();
            $stored = Property::query()->findOrFail($property->getKey());
            $this->assertSame($issued, $stored->ingest_key);
            $this->assertSame('Renamed '.(string) $sent, $stored->name);
        }
    }
}
