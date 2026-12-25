<?php

declare(strict_types=1);

namespace Tests\Feature\Accounts;

use App\Models\EmailChange;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Foundation\Testing\DatabaseMigrations;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

/**
 * The first migration of a database of the version of this project that had a change of address of its
 * own: the same table by the same migration's name, which Laravel therefore never runs again, with a
 * stamp no write gives now and an owner's key that holds the account back
 * (2026_12_25_000000_replace_email_changes_table.php).
 */
final class EmailChangeUpgradeTest extends TestCase
{
    use DatabaseMigrations;

    private const MIGRATION = '2026_12_25_000000_replace_email_changes_table';

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        config(['camis-email-change.url' => 'https://site.example/account/email/']);
    }

    /** The table as that version made it, on a database that has yet to run the new migration. */
    private function earlier(): void
    {
        Schema::drop('email_changes');
        Schema::create('email_changes', function (Blueprint $table): void {
            $table->id();
            $table->string('document_id', 24)->unique();
            $table->string('new_email', 254);
            $table->string('token_hash', 64)->unique();
            $table->string('password_stamp', 64);
            $table->dateTime('expires_at', 3);
            $table->foreignId('owner_id')->constrained('users');
            $table->foreignId('created_by_id')->nullable()->constrained('admin_users')->nullOnDelete();
            $table->foreignId('updated_by_id')->nullable()->constrained('admin_users')->nullOnDelete();
            $table->timestamps(3);
        });
        $this->assertSame(1, DB::table('migrations')->where('migration', self::MIGRATION)->delete());
    }

    /** @return list<array<string, mixed>> */
    private function shape(): array
    {
        return [Schema::getColumns('email_changes'), Schema::getForeignKeys('email_changes'), Schema::getIndexes('email_changes')];
    }

    private function account(string $name): User
    {
        $user = User::factory()->create(['username' => $name, 'email' => $name.'@example.com', 'provider' => 'local', 'confirmed' => true, 'blocked' => false]);
        $user->assignRole('authenticated');

        return $user;
    }

    public function test_a_database_of_the_earlier_version_takes_changes_of_address_once_migrated(): void
    {
        $fresh = $this->shape();
        $this->earlier();
        $alice = $this->account('alice');
        // A change its account's new password had already voided there: by its stamp alone.
        $code = str_repeat('A', 43);
        DB::table('email_changes')->insert([
            'document_id' => str_repeat('d', 24), 'new_email' => 'alice.new@example.com', 'token_hash' => hash('sha256', $code),
            'password_stamp' => str_repeat('0', 64), 'expires_at' => now()->addMinutes(20), 'owner_id' => $alice->getKey(),
        ]);

        $this->artisan('migrate', ['--force' => true])->assertSuccessful();

        $this->assertEquals($fresh, $this->shape());
        $this->postJson('/api/account/email-change/confirm', ['token' => $code])->assertStatus(400);
        $this->assertSame('alice@example.com', $alice->refresh()->email);

        $token = (string) $this->postJson('/api/auth/local', ['identifier' => 'alice@example.com', 'password' => 'password'])->json('jwt');
        $this->withToken($token)->postJson('/api/account/email-change', ['email' => 'alice.new@example.com', 'password' => 'password'])->assertOk();
        $this->withToken($token)->deleteJson('/api/users/me', ['password' => 'password'])->assertOk();
        $this->assertSame([0, 0], [EmailChange::query()->count(), User::query()->count()]);
    }

    public function test_a_migration_cut_off_after_it_dropped_the_table_makes_it_when_run_again(): void
    {
        $fresh = $this->shape();
        $this->earlier();
        Schema::drop('email_changes');

        $this->artisan('migrate', ['--force' => true])->assertSuccessful();

        $this->assertEquals($fresh, $this->shape());
    }

    public function test_a_table_of_this_version_keeps_its_rows(): void
    {
        $alice = $this->account('alice');
        $token = (string) $this->postJson('/api/auth/local', ['identifier' => 'alice@example.com', 'password' => 'password'])->json('jwt');
        $this->withToken($token)->postJson('/api/account/email-change', ['email' => 'alice.new@example.com', 'password' => 'password'])->assertOk();
        DB::table('migrations')->where('migration', self::MIGRATION)->delete();

        $this->artisan('migrate', ['--force' => true])->assertSuccessful();

        $this->assertSame($alice->getKey(), EmailChange::query()->sole()->owner_id);
    }
}
