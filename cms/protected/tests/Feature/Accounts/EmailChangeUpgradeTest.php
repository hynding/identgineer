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
 * stamp no write gives now and an owner's key that holds the account back. camis' own migration makes
 * the table anew where nothing waits in it, and this project's, before it, has nothing wait there.
 */
final class EmailChangeUpgradeTest extends TestCase
{
    use DatabaseMigrations;

    private const MIGRATION = '9999_12_31_000002_replace_earlier_email_changes_table';

    private const OURS = '2026_12_26_000000_delete_earlier_changes_of_address';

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
        $this->assertSame(2, DB::table('migrations')->whereIn('migration', [self::OURS, self::MIGRATION])->delete());
    }

    /** A change that waits in that version's table; the code of its link. */
    private function waiting(User $user): string
    {
        $code = str_repeat('A', 43);
        DB::table('email_changes')->insert([
            'document_id' => str_repeat('d', 24), 'new_email' => 'alice.new@example.com', 'token_hash' => hash('sha256', $code),
            'password_stamp' => str_repeat('0', 64), 'expires_at' => now()->addMinutes(20), 'owner_id' => $user->getKey(),
        ]);

        return $code;
    }

    /** This project's migration alone. */
    private function migrateOurs(): void
    {
        $this->artisan('migrate', ['--force' => true, '--path' => 'database/migrations/'.self::OURS.'.php'])->assertSuccessful();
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
        $code = $this->waiting($alice);

        $this->artisan('migrate', ['--force' => true])->assertSuccessful();

        $this->assertEquals($fresh, $this->shape());
        $this->postJson('/api/account/email-change/confirm', ['token' => $code])->assertStatus(400);
        $this->assertSame('alice@example.com', $alice->refresh()->email);

        $token = (string) $this->postJson('/api/auth/local', ['identifier' => 'alice@example.com', 'password' => 'password'])->json('jwt');
        $this->withToken($token)->postJson('/api/account/email-change', ['email' => 'alice.new@example.com', 'password' => 'password'])->assertOk();
        $this->withToken($token)->deleteJson('/api/users/me', ['password' => 'password'])->assertOk();
        $this->assertSame([0, 0], [EmailChange::query()->count(), User::query()->count()]);
    }

    public function test_what_waited_in_the_earlier_table_is_gone_before_camis_replaces_it(): void
    {
        $this->earlier();
        $this->waiting($this->account('alice'));

        $this->migrateOurs();

        $this->assertTrue(Schema::hasColumn('email_changes', 'password_stamp'));
        $this->assertSame(0, DB::table('email_changes')->count());
    }

    public function test_what_waits_in_another_table_of_that_name_is_left(): void
    {
        DB::table('migrations')->where('migration', self::OURS)->delete();
        Schema::drop('email_changes');
        Schema::create('email_changes', function (Blueprint $table): void {
            $table->id();
            $table->string('note');
        });
        DB::table('email_changes')->insert(['note' => 'kept']);

        $this->migrateOurs();

        $this->assertSame('kept', DB::table('email_changes')->value('note'));
    }

    public function test_a_migration_cut_off_after_it_dropped_the_table_makes_it_when_run_again(): void
    {
        $fresh = $this->shape();
        $this->earlier();
        Schema::drop('email_changes');

        $this->artisan('migrate', ['--force' => true])->assertSuccessful();

        $this->assertEquals($fresh, $this->shape());
    }
}
