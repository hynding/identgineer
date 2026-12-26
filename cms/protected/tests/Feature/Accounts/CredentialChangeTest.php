<?php

declare(strict_types=1);

namespace Tests\Feature\Accounts;

use App\Models\User;
use App\Support\StrapiProviders;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Testing\TestResponse;
use PDOException;
use PHPUnit\Framework\Attributes\DataProvider;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;
use Tests\TestCase;

/**
 * What this project asks of the account protection camis generates (App\Support\StrapiSessions and
 * the classes beside it): no session, token, edit or code outlives a change of its account's
 * password or address, and no correct sign-in is refused beside another. Another process's change is
 * made at every point of a request where one can come between (AnsweredBeside).
 */
final class CredentialChangeTest extends TestCase
{
    use AnsweredBeside;
    use RefreshDatabase;

    private const OLD = 'password';

    private const NEW = 'a new passphrase';

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        // More requests from one address than a minute allows, and a throttled one tells nothing.
        config([
            'camis.auth_throttle_per_minute' => 100_000,
            'camis.users_permissions.auth_address_throttle_per_minute' => 100_000,
            'camis.users_permissions.sessions.refresh_throttle_per_minute' => 100_000,
        ]);
        $this->watchPoints();
    }

    /** @return iterable<string, array{string}> */
    public static function modes(): iterable
    {
        yield 'legacy-support' => ['legacy-support'];
        yield 'refresh' => ['refresh'];
    }

    /** @return iterable<string, array{string, array<string, string>}> */
    public static function changes(): iterable
    {
        foreach (self::modes() as $name => [$mode]) {
            yield "a password, {$name}" => [$mode, ['password' => self::NEW]];
            yield "an address, {$name}" => [$mode, ['email' => 'moved@example.com']];
        }
    }

    private function account(string $name): User
    {
        $user = User::factory()->create(['username' => $name, 'email' => $name.'@example.com', 'password' => Hash::make(self::OLD), 'provider' => 'local', 'confirmed' => true, 'blocked' => false]);
        $user->assignRole('authenticated');

        return $user;
    }

    /** The caller of the next request alone: the app's guards keep the user they resolved. */
    private function as(?string $token): self
    {
        $this->app['auth']->forgetGuards();

        return $token === null ? $this->withoutToken() : $this->withToken($token);
    }

    private function signIn(string $name, string $password = self::OLD): TestResponse
    {
        return $this->as(null)->postJson('/api/auth/local', ['identifier' => $name.'@example.com', 'password' => $password]);
    }

    private function refresh(?string $refreshToken): TestResponse
    {
        return $this->as(null)->postJson('/api/auth/refresh', ['refreshToken' => $refreshToken]);
    }

    private function changePassword(string $token, string $from, string $to): TestResponse
    {
        return $this->as($token)->postJson('/api/auth/change-password', ['currentPassword' => $from, 'password' => $to, 'passwordConfirmation' => $to]);
    }

    private function works(TestResponse $answer): bool
    {
        $asked = $this->as($answer->json('jwt'))->getJson('/api/users/me')->status();
        $this->assertContains($asked, [200, 401, 403]);
        if ($asked === 200) {
            return true;
        }
        $refreshToken = $answer->json('refreshToken');

        if (! is_string($refreshToken)) {
            return false;
        }
        $refreshed = $this->refresh($refreshToken)->status();
        $this->assertContains($refreshed, [200, 401]);

        return $refreshed === 200;
    }

    /**
     * A change's or an edit's values, its address one of the account's own.
     *
     * @param  array<string, string>  $values
     * @return array<string, string>
     */
    private static function for(string $name, array $values): array
    {
        return isset($values['email']) ? ['email' => $name.'-'.$values['email']] + $values : $values;
    }

    /** Which of $passwords is the account's. */
    private function passwordOf(User $user, string ...$passwords): ?string
    {
        $hash = (string) $user->refresh()->password;

        return array_values(array_filter($passwords, fn (string $password): bool => Hash::check($password, $hash)))[0] ?? null;
    }

    /** @param  array<string, string>  $values */
    private static function save(User $user, array $values): void
    {
        if (isset($values['password'])) {
            $values['password'] = Hash::make($values['password']);
        }
        User::query()->findOrFail($user->getKey())->forceFill($values)->save();
    }

    private function assertNoSession(User $user, string $message): void
    {
        $this->assertSame(0, DB::table('strapi_sessions')->where('user_id', $user->getKey())->count(), $message);
        $this->assertSame(0, DB::table('personal_access_tokens')->where('tokenable_id', $user->getKey())->count(), $message);
    }

    #[DataProvider('changes')]
    public function test_a_sign_in_holds_no_token_that_outlives_a_change_beside_it(string $mode, array $change): void
    {
        config(['camis.users_permissions.jwt_management' => $mode]);
        $this->atEveryPoint(function (string $name, int $at) use ($change): void {
            $user = $this->account($name);
            $answer = $this->answeredBeside(fn () => self::save($user, self::for($name, $change)), $at, fn () => $this->signIn($name));
            if ($answer->status() !== 200) {
                $answer->assertStatus(400)->assertJsonPath('error.message', 'Invalid identifier or password');
            } else {
                $this->assertFalse($this->works($answer), "changed at point {$at}");
            }
            $this->assertNoSession($user, "changed at point {$at}");
        });
    }

    #[DataProvider('modes')]
    public function test_a_sign_in_beside_the_account_s_deletion_leaves_no_session(string $mode): void
    {
        config(['camis.users_permissions.jwt_management' => $mode]);
        $this->atEveryPoint(function (string $name, int $at): void {
            $user = $this->account($name);
            $token = (string) $this->signIn($name)->assertOk()->json('jwt');
            $delete = fn () => $this->as($token)->deleteJson('/api/users/me', ['password' => self::OLD])->assertOk();
            $answer = $this->answeredBeside($delete, $at, fn () => $this->as(null)->postJson('/api/auth/local', ['identifier' => $name, 'password' => self::OLD]));
            $this->assertContains($answer->status(), [200, 400], "deleted at point {$at}");
            $this->assertNoSession($user, "deleted at point {$at}");
        });
    }

    /** @return iterable<string, array{array<string, string>}> */
    public static function credentials(): iterable
    {
        yield 'a password' => [['password' => self::NEW]];
        yield 'an address' => [['email' => 'moved@example.com']];
    }

    #[DataProvider('credentials')]
    public function test_a_refresh_holds_no_token_that_outlives_a_change_beside_it(array $change): void
    {
        config(['camis.users_permissions.jwt_management' => 'refresh']);
        $this->atEveryPoint(function (string $name, int $at) use ($change): void {
            $user = $this->account($name);
            $before = $this->signIn($name)->assertOk();
            $answer = $this->answeredBeside(fn () => self::save($user, self::for($name, $change)), $at, fn () => $this->refresh($before->json('refreshToken')));
            if ($answer->status() !== 200) {
                $answer->assertStatus(401)->assertJsonPath('error.message', 'Invalid refresh token');
            } else {
                $this->assertFalse($this->works($answer), "changed at point {$at}");
            }
            $this->assertFalse($this->works($before), "changed at point {$at}");
            $this->assertNoSession($user, "changed at point {$at}");
        });
    }

    #[DataProvider('modes')]
    public function test_a_password_change_checked_with_the_old_password_neither_undoes_nor_outlives_another(string $mode): void
    {
        config(['camis.users_permissions.jwt_management' => $mode]);
        $this->atEveryPoint(function (string $name, int $at): void {
            $user = $this->account($name);
            $token = (string) $this->signIn($name)->assertOk()->json('jwt');
            // Another process's change, made with the old password too: only while it is the account's.
            $other = false;
            $beside = function () use ($user, &$other): void {
                if (Hash::check(self::OLD, (string) $user->refresh()->password)) {
                    self::save($user, ['password' => self::NEW]);
                    $other = true;
                }
            };
            $answer = $this->answeredBeside($beside, $at, fn () => $this->changePassword($token, self::OLD, 'the other passphrase'));
            // One of the two is made, and the token of the other works no more.
            $this->assertSame($other ? self::NEW : 'the other passphrase', $this->passwordOf($user, self::NEW, 'the other passphrase'), "changed at point {$at}");
            $this->assertSame(! $other, $answer->status() === 200 && $this->works($answer), "changed at point {$at}");
            $this->assertContains($answer->status(), [200, 400, 401], "changed at point {$at}");
        });
    }

    /** @return iterable<string, array{array<string, string>}> */
    public static function edits(): iterable
    {
        yield 'a password' => [['password' => 'the thief passphrase']];
        yield 'an address' => [['email' => 'thief@example.com']];
        yield 'both' => [['password' => 'the thief passphrase', 'email' => 'thief@example.com']];
    }

    /** With a copied token, `PUT /api/users/:id` would take the account from the owner who has just changed its password. */
    #[DataProvider('edits')]
    public function test_an_edit_sent_with_a_session_the_owner_s_change_has_ended_changes_nothing(array $edit): void
    {
        // roles.json gives it to no one: the role an administrator may give it to in the panel.
        Permission::findOrCreate('user.update');
        Role::findByName('authenticated')->givePermissionTo('user.update');
        $refused = 0;
        $this->atEveryPoint(function (string $name, int $at) use ($edit, &$refused): void {
            $user = $this->account($name);
            $token = (string) $this->signIn($name)->assertOk()->json('jwt');
            $edit = self::for($name, $edit);
            $before = null;
            $owner = function () use ($user, &$before): void {
                $before = $user->refresh()->only(['password', 'email']);
                self::save($user, ['password' => self::NEW]);
            };
            $answer = $this->answeredBeside($owner, $at, fn () => $this->as($token)->putJson('/api/users/'.$user->getKey(), $edit));
            $this->assertSame(self::NEW, $this->passwordOf($user, self::NEW, 'the thief passphrase'), "changed at point {$at}");
            // An address it did change, it changed before the owner's change.
            $this->assertSame($before['email'], $user->refresh()->email, "changed at point {$at}");
            $this->assertContains($answer->status(), [200, 401], "changed at point {$at}");
            $refused += $answer->status() === 401 ? 1 : 0;
        });
        $this->assertGreaterThan(1, $refused);
    }

    public function test_a_forged_refresh_token_is_refused_as_any_other_and_never_logged(): void
    {
        config(['camis.users_permissions.jwt_management' => 'refresh']);
        $log = storage_path('logs/laravel.log');
        $length = is_file($log) ? filesize($log) : 0;
        foreach (['abc', '', '99999999999999999999', '1 or 1=1', -1, null] as $id) {
            $claims = rtrim(strtr(base64_encode((string) json_encode(['userId' => $id, 'sessionId' => 'q'])), '+/', '-_'), '=');
            $this->refresh('e30.'.$claims.'.x')->assertStatus(401)->assertJsonPath('error.message', 'Invalid refresh token');
        }
        clearstatcache();
        $this->assertSame($length, is_file($log) ? filesize($log) : 0);
    }

    #[DataProvider('modes')]
    public function test_a_password_change_answers_with_the_one_token_that_works(string $mode): void
    {
        config(['camis.users_permissions.jwt_management' => $mode]);
        $this->account('alice');
        $first = $this->signIn('alice')->assertOk();
        $second = $this->signIn('alice')->assertOk();
        $changed = $this->changePassword((string) $first->json('jwt'), self::OLD, self::NEW)->assertOk();
        $this->assertTrue($this->works($changed));
        $this->assertFalse($this->works($first));
        $this->assertFalse($this->works($second));
        $this->signIn('alice')->assertStatus(400);
        $this->assertTrue($this->works($this->signIn('alice', self::NEW)->assertOk()));
    }

    #[DataProvider('modes')]
    public function test_a_password_or_an_address_written_anywhere_in_the_app_ends_every_session(string $mode): void
    {
        config(['camis.users_permissions.jwt_management' => $mode]);
        $user = $this->account('alice');
        $other = $this->account('bob');
        $kept = $this->signIn('bob')->assertOk();

        // As an administrator's form saves an account.
        $session = $this->signIn('alice')->assertOk();
        User::query()->findOrFail($user->getKey())->forceFill(['password' => self::NEW])->save();
        $this->assertFalse($this->works($session));

        $session = $this->signIn('alice', self::NEW)->assertOk();
        User::query()->findOrFail($user->getKey())->forceFill(['username' => 'alicia', 'email' => 'ALICE@example.com'])->save();
        $this->assertTrue($this->works($session), 'the same address in another case');
        User::query()->findOrFail($user->getKey())->forceFill(['email' => 'moved@example.com'])->save();
        $this->assertFalse($this->works($session));

        // A username beside the password, whose unique index may refuse the whole save.
        $session = $this->signIn('moved', self::NEW)->assertOk();
        User::query()->findOrFail($user->getKey())->forceFill(['username' => 'al', 'password' => self::OLD])->save();
        $this->assertFalse($this->works($session));

        $this->assertTrue($this->works($kept));
        $this->assertSame(1, $other->tokens()->count());
    }

    public function test_a_password_hashed_again_at_the_configured_cost_ends_no_session(): void
    {
        $user = $this->account('alice');
        $session = $this->signIn('alice')->assertOk();
        // As one imported from Strapi, at another cost: a sign-in hashes it again.
        DB::table('users')->where('id', $user->getKey())->update(['password' => password_hash(self::OLD, PASSWORD_BCRYPT, ['cost' => 5])]);
        $next = $this->signIn('alice')->assertOk();
        $this->assertFalse(Hash::needsRehash((string) $user->refresh()->password));
        $this->assertTrue($this->works($next));
        $this->assertTrue($this->works($session));
    }

    /** As one imported from Strapi, whose bcryptjs writes another cost. */
    private function hashedAtAnotherCost(string $name): User
    {
        $user = $this->account($name);
        DB::table('users')->where('id', $user->getKey())->update(['password' => password_hash(self::OLD, PASSWORD_BCRYPT, ['cost' => 5])]);

        return $user;
    }

    public function test_a_password_hashed_again_never_undoes_a_change_made_while_it_was_checked(): void
    {
        $this->atEveryPoint(function (string $name, int $at): void {
            $user = $this->hashedAtAnotherCost($name);
            $answer = $this->answeredBeside(fn () => self::save($user, ['password' => self::NEW]), $at, fn () => $this->signIn($name));
            $this->assertSame(self::NEW, $this->passwordOf($user, self::NEW, self::OLD), "changed at point {$at}");
            $this->assertContains($answer->status(), [200, 400], "changed at point {$at}");
            $this->assertNoSession($user, "changed at point {$at}");
        });
    }

    public function test_sign_ins_beside_each_other_that_hash_the_password_again_all_succeed(): void
    {
        $this->atEveryPoint(function (string $name, int $at): void {
            $user = $this->hashedAtAnotherCost($name);
            $other = null;
            $answer = $this->answeredBeside(function () use ($name, &$other): void {
                $other = $this->signIn($name);
            }, $at, fn () => $this->signIn($name));
            $this->assertSame([200, 200], [$answer->status(), $other?->status()], "signed in at point {$at}");
            $this->assertTrue($this->works($answer) && $this->works($other), "signed in at point {$at}");
            $this->assertFalse(Hash::needsRehash((string) $user->refresh()->password));
        });
    }

    #[DataProvider('modes')]
    public function test_a_provider_signs_in_to_an_account_whose_address_changed_before(string $mode): void
    {
        config(['camis.users_permissions.jwt_management' => $mode]);
        StrapiProviders::configure('google', ['enabled' => true, 'key' => 'k', 'secret' => 's']);
        $address = 'gina@example.com';
        Http::fake(['oauth2.googleapis.com/tokeninfo*' => function () use (&$address) {
            return Http::response(['email' => $address, 'email_verified' => 'true']);
        }]);
        // What the provider's round trip leaves in the session (App\Support\StrapiOAuth).
        $signIn = fn (): TestResponse => $this->as(null)->withSession(['strapi_grant' => ['response' => ['access_token' => 't']]])->getJson('/api/auth/google/callback');
        $first = $signIn()->assertOk();
        $address = 'gina.moved@example.com';
        User::query()->findOrFail($first->json('user.id'))->forceFill(['email' => $address])->save();
        $second = $signIn()->assertOk();
        $this->assertSame($first->json('user.id'), $second->json('user.id'));
        $this->assertTrue($this->works($second));
        $this->assertFalse($this->works($first));
    }

    /** @return iterable<string, array{string, array<string, string>}> */
    public static function logouts(): iterable
    {
        foreach (self::modes() as $name => [$mode]) {
            yield "here, {$name}" => [$mode, []];
            yield "everywhere, {$name}" => [$mode, ['scope' => 'all']];
        }
    }

    /** @param  array<string, string>  $body */
    #[DataProvider('logouts')]
    public function test_a_logout_is_no_success_while_the_database_fails_and_a_sign_in_goes_on(string $mode, array $body): void
    {
        config(['camis.users_permissions.jwt_management' => $mode]);
        $failed = 0;
        $this->atEveryPoint(function (string $name, int $at) use ($body, &$failed): void {
            $this->account($name);
            [$here, $there] = [$this->signIn($name), $this->signIn($name)];
            $asking = false;
            $answer = $this->answeredBeside(function () use (&$asking): void {
                if ($asking) {
                    $asking = false;
                    throw new QueryException('sqlite', 'select 1', [], new PDOException('the database is gone'));
                }
            }, $at, function () use ($here, $body, &$asking): TestResponse {
                $asking = true;
                $answer = $this->as($here->json('jwt'))->postJson('/api/auth/logout', $body);
                $asking = false;

                return $answer;
            });
            if (! $answer->isSuccessful()) {
                $failed++;

                return;
            }
            $this->assertFalse($this->works($here), "failed at point {$at}");
            $this->assertSame($body === [], $this->works($there), "failed at point {$at}");
        });
        $this->assertGreaterThan(0, $failed);
    }

    public function test_a_token_made_outside_a_request_is_kept_as_before(): void
    {
        $user = $this->account('alice');
        $token = $user->createToken('by hand')->plainTextToken;
        $this->as($token)->getJson('/api/users/me')->assertOk();
    }
}
