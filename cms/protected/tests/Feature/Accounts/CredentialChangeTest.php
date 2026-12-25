<?php

declare(strict_types=1);

namespace Tests\Feature\Accounts;

use App\Accounts\CredentialChanges;
use App\Models\User;
use Closure;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * No token outlives a change of its account's password or address. Another process's change is
 * made between any two queries of a sign-in, a refresh or a password change, its write and its end
 * of the account's sessions apart or together: whatever the request is answered with stops working.
 * A query inside a transaction holds the rows the change waits for, so the change is made before the
 * transaction or after it. Strapi's half is cms/tests/credential-change-interleavings.test.ts.
 */
final class CredentialChangeTest extends TestCase
{
    use RefreshDatabase;

    private const OLD = 'password';

    private const NEW = 'a new passphrase';

    /** @var list<array{int, Closure(): void}> what is still to be done, each before the query it names */
    private array $beside = [];

    private int $queries = 0;

    private bool $counting = false;

    /** Whether the other process's change was made: a password is written only over the one it was checked with. */
    private bool $changed = false;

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
        $outside = DB::transactionLevel();
        DB::connection()->beforeExecuting(function (string $query) use ($outside): void {
            // Another process waits for a row a transaction holds, but may still come just before
            // the statement that takes it.
            $takesTheRow = preg_match('/^update .users. set .id. = id\b/', $query) === 1;
            if (! $this->counting || (DB::transactionLevel() > $outside && ! $takesTheRow)) {
                return;
            }
            $this->queries++;
            $this->runBeside($this->queries);
        });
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

    /** Which of $passwords is the account's. */
    private function passwordOf(User $user, string ...$passwords): ?string
    {
        $hash = (string) $user->refresh()->password;

        return array_values(array_filter($passwords, fn (string $password): bool => Hash::check($password, $hash)))[0] ?? null;
    }

    private function runBeside(int $before): void
    {
        $this->counting = false;
        while ($this->beside !== [] && $this->beside[0][0] <= $before) {
            [, $work] = array_shift($this->beside);
            $work();
        }
        $this->counting = true;
    }

    /**
     * $request, answered while another process writes $change before its $write-th query and ends
     * the account's sessions before its $end-th.
     *
     * @param  array<string, string>  $change
     * @param  Closure(): TestResponse  $request
     */
    private function answeredBeside(User $user, array $change, int $write, int $end, Closure $request): TestResponse
    {
        if (isset($change['password'])) {
            $change['password'] = Hash::make($change['password']);
        }
        $this->queries = 0;
        $this->changed = false;
        $checked = (string) $user->refresh()->password;
        $this->beside = [
            [$write, function () use ($user, $change, $checked): void {
                $this->changed = DB::table('users')->where('id', $user->getKey())->where('password', $checked)->update($change) === 1;
            }],
            [$end, function () use ($user): void {
                if ($this->changed) {
                    CredentialChanges::endSessions($user->getKey());
                }
            }],
        ];
        $this->counting = true;
        try {
            return $request();
        } finally {
            $this->runBeside(PHP_INT_MAX);
            $this->counting = false;
        }
    }

    /**
     * Runs $try with every pair of points to write a change and to end the sessions at, until the
     * request has no more queries.
     *
     * @param  Closure(string, int, int): void  $try
     */
    private function atEveryPoint(Closure $try): void
    {
        $tried = 0;
        $last = 1;
        for ($write = 1; $write <= $last; $write++) {
            for ($end = $write; $end <= $last; $end++) {
                $try('user'.(++$tried), $write, $end);
                // One past the last query: after the request.
                $last = max($last, $this->queries + 1);
            }
        }
        $this->assertGreaterThan(5, $tried);
    }

    #[DataProvider('changes')]
    public function test_a_sign_in_holds_no_token_that_outlives_a_change_beside_it(string $mode, array $change): void
    {
        config(['camis.users_permissions.jwt_management' => $mode]);
        $this->atEveryPoint(function (string $name, int $write, int $end) use ($change): void {
            $user = $this->account($name);
            $moved = isset($change['email']) ? ['email' => $name.'-'.$change['email']] : $change;
            $answer = $this->answeredBeside($user, $moved, $write, $end, fn () => $this->signIn($name));
            $at = "written before query {$write}, ended before {$end}";
            if ($answer->status() !== 200) {
                $answer->assertStatus(400)->assertJsonPath('error.message', 'Invalid identifier or password');
            } else {
                $this->assertFalse($this->works($answer), $at);
            }
            $this->assertSame(0, DB::table('strapi_sessions')->where('user_id', $user->getKey())->count(), $at);
            $this->assertSame(0, $user->tokens()->count(), $at);
        });
    }

    #[DataProvider('changes')]
    public function test_a_refresh_holds_no_token_that_outlives_a_change_beside_it(string $mode, array $change): void
    {
        config(['camis.users_permissions.jwt_management' => 'refresh']);
        if ($mode !== 'refresh') {
            $this->refresh('none')->assertStatus(401);

            return;
        }
        $this->atEveryPoint(function (string $name, int $write, int $end) use ($change): void {
            $user = $this->account($name);
            $before = $this->signIn($name)->assertOk();
            $moved = isset($change['email']) ? ['email' => $name.'-'.$change['email']] : $change;
            $answer = $this->answeredBeside($user, $moved, $write, $end, fn () => $this->refresh($before->json('refreshToken')));
            $at = "written before query {$write}, ended before {$end}";
            if ($answer->status() !== 200) {
                $answer->assertStatus(401)->assertJsonPath('error.message', 'Invalid refresh token');
            } else {
                $this->assertFalse($this->works($answer), $at);
            }
            $this->assertFalse($this->works($before), $at);
            $this->assertSame(0, DB::table('strapi_sessions')->where('user_id', $user->getKey())->count(), $at);
            $this->assertSame(0, $user->tokens()->count(), $at);
        });
    }

    #[DataProvider('modes')]
    public function test_a_password_change_checked_with_the_old_password_neither_undoes_nor_outlives_another(string $mode): void
    {
        config(['camis.users_permissions.jwt_management' => $mode]);
        $this->atEveryPoint(function (string $name, int $write, int $end): void {
            $user = $this->account($name);
            $token = (string) $this->signIn($name)->assertOk()->json('jwt');
            $answer = $this->answeredBeside($user, ['password' => self::NEW], $write, $end, fn () => $this->changePassword($token, self::OLD, 'the other passphrase'));
            $at = "written before query {$write}, ended before {$end}";
            // One of the two is made, and the token of the other works no more.
            $this->assertSame($this->changed ? self::NEW : 'the other passphrase', $this->passwordOf($user, self::NEW, 'the other passphrase'), $at);
            $this->assertSame(! $this->changed, $answer->status() === 200 && $this->works($answer), $at);
            $this->assertContains($answer->status(), [200, 400, 401], $at);
        });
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

    public function test_a_password_hashed_again_never_undoes_a_change_made_while_it_was_checked(): void
    {
        $this->atEveryPoint(function (string $name, int $write, int $end): void {
            $user = $this->account($name);
            DB::table('users')->where('id', $user->getKey())->update(['password' => password_hash(self::OLD, PASSWORD_BCRYPT, ['cost' => 5])]);
            $answer = $this->answeredBeside($user, ['password' => self::NEW], $write, $end, fn () => $this->signIn($name));
            $at = "written before query {$write}, ended before {$end}";
            $this->assertSame($this->changed ? self::NEW : self::OLD, $this->passwordOf($user, self::NEW, self::OLD), $at);
            $this->assertSame(! $this->changed, $answer->status() === 200 && $this->works($answer), $at);
        });
    }

    public function test_a_token_made_outside_a_request_is_kept_as_before(): void
    {
        $user = $this->account('alice');
        $token = $user->createToken('by hand')->plainTextToken;
        $this->as($token)->getJson('/api/users/me')->assertOk();
    }
}
