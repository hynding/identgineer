<?php

declare(strict_types=1);

namespace Tests\Feature\Accounts;

use App\Models\EmailChange;
use App\Models\User;
use App\Security\DeploymentCheck;
use App\Support\StrapiAccounts;
use App\Support\StrapiError;
use Closure;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Database\Events\TransactionBeginning;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Mail\Events\MessageSending;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Testing\TestResponse;
use PDO;
use PDOException;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\Mailer\Exception\TransportException;
use Symfony\Component\Mailer\SentMessage;
use Symfony\Component\Mime\Email;
use Tests\TestCase;

/**
 * What this project's client packages and documents promise of the change of address camis generates
 * (App\Support\CamisEmailChanges), as this project sets it up: cms/tests/strapi holds the generated
 * Strapi project to the same.
 *
 * A signed-in user changes their account's address: they ask with their password, the new address
 * is sent a link, and the change happens only when the link is followed, within
 * half an hour. The old address is told when it is asked for and when it is
 * done, and every session ends with the change. A link works once, and stops working when a newer
 * change is asked for, when the password or the address changes, when the account is deleted or when it is
 * cancelled. Whether another account holds the new address is never in an answer: that address is
 * sent a notice in place of the link. Nobody else reads, cancels or resends an account's change.
 */
final class EmailChangeTest extends TestCase
{
    use AnsweredBeside;
    use RefreshDatabase;

    private const LINK = 'https://site.example/account/email/';

    /** The reset code last given to the account. */
    private string $lastReset = '';

    private const REFUSED_LINK = 'This link is not valid, or has expired';

    private const LIFETIME_MINUTES = 30;

    private const PER_HOUR = 5;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        config(['camis-email-change.url' => self::LINK]);
    }

    private function account(string $name, ?string $username = null): User
    {
        $user = User::factory()->create(['username' => $username ?? $name, 'email' => $name.'@example.com', 'provider' => 'local', 'confirmed' => true, 'blocked' => false]);
        $user->assignRole('authenticated');

        return $user;
    }

    private function signIn(string $identifier, string $password = 'password'): TestResponse
    {
        return $this->as(null)->postJson('/api/auth/local', ['identifier' => $identifier, 'password' => $password]);
    }

    private function token(string $name, ?string $username = null): string
    {
        $this->account($name, $username);

        return (string) $this->signIn($name.'@example.com')->assertOk()->json('jwt');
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

    /** @param array<string, mixed>|null $body */
    private function ask(?string $token, string $email, string $password = 'password', ?array $body = null): TestResponse
    {
        return $this->as($token)->postJson('/api/account/email-change', $body ?? ['password' => $password, 'email' => $email]);
    }

    private function resend(?string $token): TestResponse
    {
        return $this->as($token)->postJson('/api/account/email-change/resend');
    }

    private function confirm(mixed $code): TestResponse
    {
        return $this->as(null)->postJson('/api/account/email-change/confirm', ['token' => $code]);
    }

    /** @return list<array{to: string, subject: string, text: string}> every mail sent so far */
    private function mails(): array
    {
        /** @var \Symfony\Component\Mailer\Transport\ArrayTransport $transport */
        $transport = app('mailer')->getSymfonyTransport();

        return array_values(array_map(function (SentMessage $sent): array {
            $email = $sent->getOriginalMessage();
            $this->assertInstanceOf(Email::class, $email);

            return [
                'to' => implode(',', array_map(fn ($address) => $address->getAddress(), $email->getTo())),
                'subject' => (string) $email->getSubject(),
                'text' => (string) $email->getTextBody(),
                'html' => $email->getHtmlBody(),
            ];
        }, $transport->messages()->all()));
    }

    /** @return list<array{to: string, subject: string, text: string}> */
    private function mailsTo(string $address): array
    {
        return array_values(array_filter($this->mails(), fn (array $mail) => $mail['to'] === $address));
    }

    /** The code in the newest link sent to $address. */
    private function codeSentTo(string $address): string
    {
        $mails = $this->mailsTo($address);
        $this->assertNotEmpty($mails, 'no mail to '.$address);
        $text = end($mails)['text'];
        $this->assertSame(1, preg_match('#'.preg_quote(self::LINK, '#').'\?code=([A-Za-z0-9_-]+)#', $text, $match), $text);

        return $match[1];
    }

    private function refusedLink(TestResponse $response): void
    {
        $response->assertStatus(400)
            ->assertJsonPath('error.name', 'ValidationError')
            ->assertJsonPath('error.message', self::REFUSED_LINK)
            ->assertHeader('Cache-Control', 'no-store, private');
    }

    public function test_a_change_waits_for_the_link_sent_to_the_new_address_and_the_old_address_is_told(): void
    {
        $token = $this->token('alice');
        $before = now();

        $answer = $this->ask($token, 'Alice.New@Example.com')->assertOk()
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertJsonPath('data.email', 'alice.new@example.com');
        $this->assertSame(['email', 'expiresAt'], array_keys((array) $answer->json('data')));
        $expires = \Carbon\CarbonImmutable::parse((string) $answer->json('data.expiresAt'));
        $this->assertEqualsWithDelta($before->addMinutes(self::LIFETIME_MINUTES)->getTimestamp(), $expires->getTimestamp(), 5);

        $this->assertSame('alice@example.com', User::query()->where('username', 'alice')->value('email'));
        $code = $this->codeSentTo('alice.new@example.com');
        $this->assertMatchesRegularExpression('/\A[A-Za-z0-9_-]{43}\z/', $code);
        $this->assertStringContainsString('the address of an Identgineer account', $this->mailsTo('alice.new@example.com')[0]['text']);
        $this->assertStringContainsString('30 minutes', $this->mailsTo('alice.new@example.com')[0]['text']);

        $old = $this->mailsTo('alice@example.com');
        $this->assertCount(1, $old);
        $this->assertStringContainsString('alice.new@example.com', $old[0]['text']);
        $this->assertStringNotContainsString($code, $old[0]['text']);
        $this->assertStringContainsString('change your password', $old[0]['text']);
        // Plain text alone: nothing typed into a request is ever read as markup.
        $this->assertNull($old[0]['html']);
        $this->assertCount(2, $this->mails());

        // Stored as its hash alone, which no answer gives out.
        $row = EmailChange::query()->sole();
        $this->assertSame(hash('sha256', $code), $row->token_hash);
        $this->assertStringNotContainsString($code, (string) json_encode($row->getAttributes()));
        $listed = $this->as($token)->getJson('/api/email-changes')->assertOk();
        $this->assertSame('alice.new@example.com', $listed->json('data.0.newEmail'));
        $this->assertNotNull($listed->json('data.0.expiresAt'));
        $this->assertStringNotContainsString($row->token_hash, $listed->getContent());
        $this->assertStringNotContainsString('tokenHash', $listed->getContent());
    }

    public function test_following_the_link_changes_the_address_ends_every_session_and_tells_the_old_address(): void
    {
        $token = $this->token('alice');
        $other = (string) $this->signIn('alice@example.com')->json('jwt');
        $this->ask($token, 'alice.new@example.com')->assertOk();

        $this->confirm($this->codeSentTo('alice.new@example.com'))->assertOk()
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertExactJson(['data' => ['email' => 'alice.new@example.com']]);

        $this->assertSame('alice.new@example.com', User::query()->where('username', 'alice')->value('email'));
        $this->assertSame(0, EmailChange::query()->count());
        $this->as($token)->getJson('/api/users/me')->assertUnauthorized();
        $this->as($other)->getJson('/api/users/me')->assertUnauthorized();
        $this->signIn('alice@example.com')->assertStatus(400);
        $this->signIn('alice.new@example.com')->assertOk();

        $old = $this->mailsTo('alice@example.com');
        $this->assertCount(2, $old);
        $this->assertStringContainsString('alice.new@example.com', $old[1]['text']);
        $this->assertStringContainsString('signed out', $old[1]['text']);
    }

    public function test_a_username_that_was_the_old_address_follows_the_address(): void
    {
        $token = $this->token('alice', 'alice@example.com');
        $this->ask($token, 'alice.new@example.com')->assertOk();
        $this->confirm($this->codeSentTo('alice.new@example.com'))->assertOk();

        $this->assertSame(['alice.new@example.com'], User::query()->pluck('username')->all());
        $this->signIn('alice@example.com')->assertStatus(400);
    }

    public function test_a_link_works_once(): void
    {
        $token = $this->token('alice');
        $this->ask($token, 'alice.new@example.com')->assertOk();
        $code = $this->codeSentTo('alice.new@example.com');

        $this->confirm($code)->assertOk();
        $this->refusedLink($this->confirm($code));
    }

    public function test_a_link_expires_after_its_lifetime_and_the_change_goes_with_it(): void
    {
        $token = $this->token('alice');
        $this->ask($token, 'alice.new@example.com')->assertOk();
        $code = $this->codeSentTo('alice.new@example.com');

        $this->travel(self::LIFETIME_MINUTES * 60 + 1)->seconds();

        $this->refusedLink($this->confirm($code));
        $this->assertSame(0, EmailChange::query()->count());
        $this->assertSame('alice@example.com', User::query()->value('email'));
    }

    public function test_a_guessed_or_malformed_code_is_refused_as_an_expired_one_is(): void
    {
        $token = $this->token('alice');
        $this->ask($token, 'alice.new@example.com')->assertOk();
        $code = $this->codeSentTo('alice.new@example.com');

        $guessed = substr($code, 0, -1).($code[42] === 'A' ? 'B' : 'A');
        foreach ([$guessed, str_repeat('A', 43), 'x', '', str_repeat('A', 600), 42, null, ['$ne' => 'x'], hash('sha256', $code)] as $wrong) {
            $this->refusedLink($this->confirm($wrong));
        }
        // Over the endpoint's declared body size: camis refuses it before the handler.
        $this->travel(61)->seconds(); // past camis' throttle of the client address, ten a minute
        $this->confirm(str_repeat('A', 5000))->assertStatus(413);
        $this->refusedLink($this->as(null)->postJson('/api/account/email-change/confirm', []));
        $this->assertSame('alice@example.com', User::query()->value('email'));
        $this->confirm($code)->assertOk();
    }

    public function test_a_newer_request_replaces_the_older_one(): void
    {
        $token = $this->token('alice');
        $this->ask($token, 'first@example.com')->assertOk();
        $first = $this->codeSentTo('first@example.com');
        $this->ask($token, 'second@example.com')->assertOk();

        $this->assertSame(1, EmailChange::query()->count());
        $this->refusedLink($this->confirm($first));
        $this->confirm($this->codeSentTo('second@example.com'))->assertOk()->assertJsonPath('data.email', 'second@example.com');
    }

    public function test_a_password_change_cancels_the_change(): void
    {
        $token = $this->token('alice');
        $this->ask($token, 'alice.new@example.com')->assertOk();
        $code = $this->codeSentTo('alice.new@example.com');

        $this->as($token)->postJson('/api/auth/change-password', ['currentPassword' => 'password', 'password' => 'a new passphrase', 'passwordConfirmation' => 'a new passphrase'])->assertOk();

        $this->refusedLink($this->confirm($code));
        $this->assertSame('alice@example.com', User::query()->value('email'));
    }

    /** @return iterable<string, array{array<string, string>}> */
    public static function changes(): iterable
    {
        yield 'a password' => [['password' => 'a new passphrase']];
        yield 'an address' => [['email' => 'given@example.com']];
    }

    #[DataProvider('changes')]
    public function test_an_administrator_s_change_of_the_password_or_address_cancels_the_change(array $change): void
    {
        $token = $this->token('alice');
        $this->ask($token, 'alice.new@example.com')->assertOk();
        $code = $this->codeSentTo('alice.new@example.com');

        User::query()->sole()->forceFill($change)->save();

        $this->refusedLink($this->confirm($code));
        $this->assertSame($change['email'] ?? 'alice@example.com', User::query()->value('email'));
    }

    #[DataProvider('changes')]
    public function test_a_link_followed_beside_a_change_of_the_password_or_address_never_applies_after_it(array $change): void
    {
        $this->watchPoints();
        $this->atEveryPoint(function (string $name, int $at) use ($change): void {
            $this->travel(61)->seconds(); // past camis' throttle of the client address, ten a minute
            $token = $this->token($name);
            $this->ask($token, $name.'.new@example.com')->assertOk();
            $code = $this->codeSentTo($name.'.new@example.com');
            $given = isset($change['email']) ? ['email' => $name.'.given@example.com'] : $change;
            $first = null;
            $answer = $this->answeredBeside(function () use ($name, $given, &$first): void {
                $user = User::query()->where('username', $name)->sole();
                $first = $user->email;
                $user->forceFill($given)->save();
            }, $at, fn () => $this->confirm($code));
            // The link is followed before the other change, or refused.
            $this->assertSame($answer->status() === 200 ? $name.'.new@example.com' : $name.'@example.com', $first, "changed at point {$at}");
            $this->assertSame($given['email'] ?? $first, User::query()->where('username', $name)->value('email'), "changed at point {$at}");
        });
    }

    #[DataProvider('changes')]
    public function test_a_change_asked_for_beside_a_change_of_the_password_or_address_leaves_no_link_that_works(array $change): void
    {
        $this->watchPoints();
        $refused = 0;
        $this->atEveryPoint(function (string $name, int $at) use ($change, &$refused): void {
            $this->travel(61)->seconds(); // past camis' throttle of the client address
            $token = $this->token($name);
            $given = isset($change['email']) ? ['email' => $name.'.given@example.com'] : $change;
            $answer = $this->answeredBeside(
                static fn () => User::query()->where('username', $name)->sole()->forceFill($given)->save(),
                $at,
                fn () => $this->ask($token, $name.'.theirs@example.com'),
            );
            $this->assertContains($answer->status(), [200, 400, 401], "changed at point {$at}");
            $refused += $answer->status() === 200 ? 0 : 1;
            $this->assertSame(0, EmailChange::query()->count(), "changed at point {$at}");
            if ($this->mailsTo($name.'.theirs@example.com') !== []) {
                $this->refusedLink($this->confirm($this->codeSentTo($name.'.theirs@example.com')));
            }
            $this->assertSame($given['email'] ?? $name.'@example.com', User::query()->where('username', $name)->value('email'), "changed at point {$at}");
        });
        $this->assertGreaterThan(1, $refused);
    }

    public function test_a_reset_code_mailed_to_the_old_address_ends_with_the_change_whoever_makes_it(): void
    {
        $token = $this->token('alice');
        $reset = function (): void {
            $code = bin2hex(random_bytes(64));
            User::query()->sole()->forceFill(['reset_password_token' => $code])->save();
            $this->travel(61)->seconds();
            $this->lastReset = $code;
        };
        $use = fn (): TestResponse => $this->as(null)->postJson('/api/auth/reset-password', ['code' => $this->lastReset, 'password' => 'a new passphrase', 'passwordConfirmation' => 'a new passphrase']);

        $this->ask($token, 'alice.new@example.com')->assertOk();
        $reset();
        $this->confirm($this->codeSentTo('alice.new@example.com'))->assertOk();
        $use()->assertStatus(400)->assertJsonPath('error.message', 'Incorrect code provided');

        $reset();
        User::query()->sole()->forceFill(['email' => 'given@example.com'])->save();
        $use()->assertStatus(400)->assertJsonPath('error.message', 'Incorrect code provided');
        $this->signIn('given@example.com')->assertOk();
    }

    public function test_deleting_the_account_deletes_its_change(): void
    {
        $token = $this->token('alice');
        $this->ask($token, 'alice.new@example.com')->assertOk();
        $code = $this->codeSentTo('alice.new@example.com');

        $this->as($token)->deleteJson('/api/users/me', ['password' => 'password'])->assertOk();

        $this->assertSame(0, EmailChange::query()->count());
        $this->refusedLink($this->confirm($code));
        $this->assertSame(0, User::query()->count());
    }

    public function test_no_one_but_the_server_makes_a_change_or_moves_one_to_another_account(): void
    {
        $this->ask($this->token('mallory'), 'mallory.new@example.com')->assertOk();
        $victim = $this->account('victim');
        $moves = [
            static fn () => EmailChange::query()->sole()->forceFill(['owner_id' => $victim->getKey()])->save(),
            static fn () => EmailChange::query()->sole()->replicate()->forceFill(['owner_id' => $victim->getKey()])->save(),
        ];
        foreach ($moves as $move) {
            try {
                $move();
                $this->fail('the change was written');
            } catch (StrapiError $refused) {
                $this->assertSame(403, $refused->status);
            }
        }

        $this->confirm($this->codeSentTo('mallory.new@example.com'))->assertOk();
        $this->assertSame('victim@example.com', $victim->refresh()->email);
    }

    public function test_an_account_deleted_beside_its_request_leaves_no_change(): void
    {
        $this->watchPoints();
        $this->atEveryPoint(function (string $name, int $at): void {
            $token = $this->token($name);
            $user = User::query()->where('username', $name)->firstOrFail();

            $answer = $this->answeredBeside(
                static fn () => StrapiAccounts::delete($user),
                $at,
                fn () => $this->ask($token, $name.'.new@example.com'),
            );

            $this->assertLessThan(500, $answer->getStatusCode(), 'at point '.$at);
            $this->assertSame(0, EmailChange::query()->count(), 'at point '.$at);
            $this->assertFalse(User::query()->where('username', $name)->exists(), 'at point '.$at);
        });
    }

    /**
     * Runs $work on a new database of its own, outside the transaction each test is in: only there is
     * a transaction of the app the outermost one, whose isolation it sets and which it runs again.
     *
     * @param  Closure(NamedPostgres): void  $work
     */
    private function onADatabaseOfItsOwn(Closure $work): void
    {
        $suites = DB::getDefaultConnection();
        config(['database.connections.named' => ['driver' => 'named', 'name' => 'named', 'foreign_key_constraints' => true]]);
        DB::extend('named', static fn (array $config): NamedPostgres => new NamedPostgres(new PDO('sqlite::memory:'), ':memory:', '', $config));
        DB::setDefaultConnection('named');
        try {
            $this->artisan('migrate', ['--database' => 'named'])->assertSuccessful();
            $this->seed(RolePermissionSeeder::class);
            $connection = DB::connection();
            $this->assertInstanceOf(NamedPostgres::class, $connection);
            $work($connection);
        } finally {
            DB::setDefaultConnection($suites);
        }
    }

    /**
     * What alice's request for a change, and then her link, each send in their transaction.
     *
     * @return array{list<string>, list<string>}
     */
    private function transactionsOfAChange(string $token): array
    {
        $outside = DB::transactionLevel();
        /** @var list<list<string>> $transactions */
        $transactions = [];
        Event::listen(function (TransactionBeginning $began) use (&$transactions, $outside): void {
            if ($began->connection->transactionLevel() === $outside + 1) {
                $transactions[] = [];
            }
        });
        DB::listen(function (QueryExecuted $query) use (&$transactions, $outside): void {
            if (DB::transactionLevel() > $outside && $transactions !== []) {
                $transactions[array_key_last($transactions)][] = $query->sql;
            }
        });
        $this->ask($token, 'alice.new@example.com')->assertOk();
        $this->confirm($this->codeSentTo('alice.new@example.com'))->assertOk();
        $ours = array_values(array_filter($transactions, static fn (array $sent) => str_contains(implode(';', $sent), 'email_changes')));
        $this->assertCount(2, $ours);

        return $ours;
    }

    public function test_asking_and_confirming_read_what_is_committed_whatever_postgresql_s_default_is(): void
    {
        $this->onADatabaseOfItsOwn(function (NamedPostgres $connection): void {
            $token = $this->token('alice');
            $connection->named = true;
            // At a default of repeatable read, one that waited for the account's row would be refused.
            foreach ($this->transactionsOfAChange($token) as $sent) {
                $this->assertSame('SET TRANSACTION ISOLATION LEVEL READ COMMITTED', $sent[0]);
            }
        });
    }

    public function test_asking_and_confirming_take_the_account_s_row_before_anything_of_the_change(): void
    {
        [$asked, $confirmed] = $this->transactionsOfAChange($this->token('alice'));
        foreach ([$asked, $confirmed] as $sent) {
            // MySQL's lock, and the write by which camis takes it on the others.
            $this->assertMatchesRegularExpression('/^(select .+ from `users` .+ for update|update "users" set "id" = \\? where "id" = \\?)$/', $sent[0]);
        }
    }

    /** @return iterable<string, array{int, int}> */
    public static function deadlocks(): iterable
    {
        yield 'once' => [1, 200];
        yield 'each time' => [PHP_INT_MAX, 503];
    }

    #[DataProvider('deadlocks')]
    public function test_a_link_whose_transaction_the_database_undoes_for_a_deadlock_is_followed_again_or_stays_good(int $times, int $status): void
    {
        $this->onADatabaseOfItsOwn(function (NamedPostgres $connection) use ($times, $status): void {
            $connection->beforeExecuting(function (string $sql) use (&$times): void {
                if ($times > 0 && preg_match('/^update "users" set "email"/', $sql) === 1) {
                    $times--;
                    throw new PDOException('SQLSTATE[40001]: Serialization failure: 1213 Deadlock found when trying to get lock; try restarting transaction');
                }
            });
            $this->ask($this->token('alice'), 'alice.new@example.com')->assertOk();
            $code = $this->codeSentTo('alice.new@example.com');
            // Never the ValidationError of a code that is no good, which the identity client takes for one.
            $this->confirm($code)->assertStatus($status);
            $this->assertSame([$status === 200 ? 'alice.new@example.com' : 'alice@example.com'], User::query()->pluck('email')->all());
            if ($status !== 200) {
                $times = 0;
                $this->confirm($code)->assertOk();
                $this->assertSame(['alice.new@example.com'], User::query()->pluck('email')->all());
            }
        });
    }

    /** As cron calls the scheduler each minute: camis' sweep beside this project's purge of events. */
    public function test_the_daily_sweep_takes_the_changes_past_their_time_and_no_other(): void
    {
        $sweep = now('UTC')->addDay()->setTime(3, 41);
        $this->travelTo($sweep->copy()->subMinutes(40));
        $this->ask($this->token('alice'), 'alice.new@example.com')->assertOk();
        $this->travelTo($sweep->copy()->subMinutes(20));
        $this->ask($this->token('bob'), 'bob.new@example.com')->assertOk();
        // Asking deletes what has expired by then: alice's has not yet.
        $this->assertSame(2, EmailChange::query()->count());

        $this->travelTo($sweep->copy()->setTime(3, 17));
        $this->artisan('schedule:run')->expectsOutputToContain('PurgeExpiredEvents')->assertSuccessful();
        $this->assertSame(2, EmailChange::query()->count());

        $this->travelTo($sweep);
        $this->artisan('schedule:run')->expectsOutputToContain('expired changes of address')->assertSuccessful();

        $this->assertSame(['bob.new@example.com'], EmailChange::query()->pluck('new_email')->all());
        $this->confirm($this->codeSentTo('bob.new@example.com'))->assertOk();
    }

    public function test_a_deploy_after_the_first_keeps_the_changes_that_wait(): void
    {
        $this->ask($this->token('alice'), 'alice.new@example.com')->assertOk();

        $this->artisan('migrate', ['--force' => true])->expectsOutputToContain('Nothing to migrate')->assertSuccessful();

        $this->confirm($this->codeSentTo('alice.new@example.com'))->assertOk();
    }

    public function test_the_look_for_an_address_in_use_reads_every_account_whether_it_finds_one_or_not(): void
    {
        $this->account('bob');
        $token = $this->token('alice');
        $looks = [];
        DB::listen(function (QueryExecuted $query) use (&$looks): void {
            if (str_contains($query->sql, 'lower(username)')) {
                $looks[] = $query->sql;
            }
        });
        $this->ask($token, 'bob@example.com')->assertOk();
        $this->ask($token, 'free@example.com')->assertOk();

        $this->assertCount(2, $looks);
        foreach ($looks as $sql) {
            // One that stops at the first match tells by its time whether there is one.
            $this->assertDoesNotMatchRegularExpression('/\\b(limit|exists)\\b/i', $sql);
        }
    }

    public function test_the_owner_cancels_the_change(): void
    {
        $token = $this->token('alice');
        $this->ask($token, 'alice.new@example.com')->assertOk();
        $code = $this->codeSentTo('alice.new@example.com');
        $id = (string) $this->as($token)->getJson('/api/email-changes')->json('data.0.documentId');

        $this->as($token)->deleteJson('/api/email-changes/'.$id)->assertNoContent();

        $this->refusedLink($this->confirm($code));
    }

    public function test_a_wrong_password_is_refused_and_nothing_is_sent_or_kept(): void
    {
        $token = $this->token('alice');

        foreach (['wrong password', ''] as $password) {
            $this->ask($token, 'alice.new@example.com', $password)->assertStatus(400)
                ->assertJsonPath('error.name', 'ValidationError')
                ->assertJsonPath('error.message', 'The provided current password is invalid');
        }
        $this->ask($token, 'alice.new@example.com', body: ['email' => 'alice.new@example.com'])->assertStatus(400)
            ->assertJsonPath('error.message', 'The provided current password is invalid');

        $this->assertSame([], $this->mails());
        $this->assertSame(0, EmailChange::query()->count());
    }

    public function test_the_current_address_and_a_malformed_one_are_refused_by_field(): void
    {
        $this->token('alice');

        foreach (['ALICE@example.com', 'not-an-address', 'a b@example.com', '@example.com', 'alice@example', 'alice@@example.com', str_repeat('a', 243).'@example.com', '', 42, null] as $email) {
            // Past camis' throttle of the client address, six a minute, with a token that lasts.
            $this->travel(61)->seconds();
            $token = (string) $this->signIn('alice@example.com')->json('jwt');
            $this->ask($token, 'x', body: ['password' => 'password', 'email' => $email])->assertStatus(400)
                ->assertJsonPath('error.name', 'ValidationError')
                ->assertJsonPath('error.details.errors.0.path', ['email']);
        }
        $this->ask($token, 'x', body: ['password' => 'wrong', 'email' => 'not-an-address'])->assertStatus(400)
            ->assertJsonPath('error.details.errors.0.path', ['email']);

        $this->assertSame([], $this->mails());
        $this->assertSame(0, EmailChange::query()->count());
    }

    public function test_spellings_that_are_not_a_plain_address_are_refused_before_anything_is_stored_or_counted(): void
    {
        $this->token('alice');
        $this->token('victim');
        $spellings = [
            '<victim@example.com>', 'victim@example.com.', 'x,victim@example.com', '"victim@example.com"',
            "a\u{0}b@example.com", '"victim"@example.com', 'victim@[127.0.0.1]', 'a@1.2.3.4',
            'a..b@example.com', '.a@example.com', 'a@-example.com', 'a@exa_mple.com', 'a(b)@example.com',
            'a\\b@example.com', 'a;b@example.com', "a\u{7f}b@example.com", str_repeat('l', 65).'@example.com',
        ];
        foreach ($spellings as $email) {
            // Past camis' throttle of the client address, six a minute, with a token that lasts.
            $this->travel(61)->seconds();
            $token = (string) $this->signIn('alice@example.com')->json('jwt');
            $this->ask($token, $email)->assertStatus(400)
                ->assertJsonPath('error.name', 'ValidationError')
                ->assertJsonPath('error.details.errors.0.path', ['email']);
        }

        $this->assertSame([], $this->mails());
        $this->assertSame(0, EmailChange::query()->count());
        // None of them was counted against the hour.
        $this->travel(61)->seconds();
        $token = (string) $this->signIn('alice@example.com')->json('jwt');
        for ($i = 1; $i <= self::PER_HOUR; $i++) {
            $this->ask($token, "new{$i}@example.com")->assertOk();
        }
    }

    public function test_an_address_is_kept_in_lower_case_an_international_domain_in_its_xn_form(): void
    {
        $token = $this->token('alice');

        $this->ask($token, 'Elodie@XN--Exmple-CUA.FR')->assertOk()
            ->assertJsonPath('data.email', 'elodie@xn--exmple-cua.fr');

        $this->assertSame('elodie@xn--exmple-cua.fr', EmailChange::query()->value('new_email'));
        $this->assertCount(1, $this->mailsTo('elodie@xn--exmple-cua.fr'));
    }

    public function test_an_address_outside_ascii_is_refused_naming_its_ascii_form_before_anything_is_stored(): void
    {
        $this->account('bob');
        $this->token('alice');
        // Spellings a mailer folds to bob@example.com under UTS-46, or that another account's
        // address differs from only in its script.
        $spellings = [
            "bob@\u{ff45}\u{ff58}\u{ff41}\u{ff4d}\u{ff50}\u{ff4c}\u{ff45}.com",
            "bob@\u{1d41e}\u{1d431}\u{1d41a}\u{1d426}\u{1d429}\u{1d425}\u{1d41e}.com",
            "\u{ff42}ob@example.com", "\u{212a}ate@example.com", "bob@ex\u{e4}mple.com", "\u{e9}lodie@example.fr",
        ];
        foreach ($spellings as $email) {
            // Past camis' throttle of the client address, six a minute, with a token that lasts.
            $this->travel(61)->seconds();
            $token = (string) $this->signIn('alice@example.com')->json('jwt');
            $this->ask($token, $email)->assertStatus(400)
                ->assertJsonPath('error.name', 'ValidationError')
                ->assertJsonPath('error.details.errors.0.path', ['email'])
                ->assertJsonPath('error.details.errors.0.message', 'email must be a valid email in ASCII, an international domain in its xn-- form');
        }

        $this->assertSame([], $this->mails());
        $this->assertSame(0, EmailChange::query()->count());
    }

    public function test_an_address_another_account_has_as_its_username_is_answered_as_a_taken_one(): void
    {
        $this->account('bob', 'alice.new@example.com');
        $token = $this->token('alice');

        $this->ask($token, 'alice.new@example.com')->assertOk()->assertJsonPath('data.email', 'alice.new@example.com');

        $mails = $this->mailsTo('alice.new@example.com');
        $this->assertCount(1, $mails);
        $this->assertStringNotContainsString('code=', $mails[0]['text']);
        $this->assertStringContainsString('already uses this address', $mails[0]['text']);
    }

    public function test_an_address_another_account_takes_as_its_username_after_the_request_is_refused_when_the_link_is_followed(): void
    {
        $token = $this->token('alice');
        $this->ask($token, 'alice.new@example.com')->assertOk();
        $code = $this->codeSentTo('alice.new@example.com');
        $this->account('bob', 'alice.new@example.com');

        $this->refusedLink($this->confirm($code));
        $this->assertSame('alice@example.com', User::query()->where('username', 'alice')->value('email'));
    }

    public function test_a_mail_that_cannot_be_made_is_a_503_that_keeps_nothing_and_logs_no_address(): void
    {
        $token = $this->token('alice');
        \Illuminate\Support\Facades\Mail::shouldReceive('raw')->andThrow(
            new \Symfony\Component\Mime\Exception\RfcComplianceException('Email "alice.new@example.com" does not comply with addr-spec of RFC 2822.'),
        );
        $logged = [];
        \Illuminate\Support\Facades\Log::listen(function (\Illuminate\Log\Events\MessageLogged $event) use (&$logged): void {
            $logged[] = $event->message.json_encode($event->context);
        });

        $this->ask($token, 'alice.new@example.com')->assertStatus(503)->assertJsonPath('error.name', 'ServiceUnavailableError');

        $this->assertSame(0, EmailChange::query()->count());
        $this->assertNotEmpty($logged);
        foreach ($logged as $line) {
            $this->assertStringNotContainsString('@', $line);
        }
    }

    public function test_an_address_another_account_holds_gets_the_same_answer_and_a_notice_in_place_of_a_link(): void
    {
        $this->account('bob');
        $token = $this->token('alice');

        $taken = $this->ask($token, 'Bob@example.com')->assertOk()->assertJsonPath('data.email', 'bob@example.com');
        $this->assertSame(['email', 'expiresAt'], array_keys((array) $taken->json('data')));
        $this->as($token)->getJson('/api/email-changes')->assertOk()->assertJsonPath('data.0.newEmail', 'bob@example.com');
        $this->resend($token)->assertOk()->assertJsonPath('data.email', 'bob@example.com');

        $notices = $this->mailsTo('bob@example.com');
        $this->assertCount(2, $notices);
        foreach ($notices as $notice) {
            $this->assertStringNotContainsString('code=', $notice['text']);
            $this->assertStringContainsString('already', $notice['text']);
        }
        $this->assertCount(1, $this->mailsTo('alice@example.com'));
        $this->assertSame(['bob@example.com', 'alice@example.com'], User::query()->orderBy('id')->pluck('email')->all());
    }

    public function test_an_address_taken_after_the_request_is_refused_when_the_link_is_followed(): void
    {
        $token = $this->token('alice');
        $this->ask($token, 'alice.new@example.com')->assertOk();
        $code = $this->codeSentTo('alice.new@example.com');
        $this->account('alice.new');

        $this->refusedLink($this->confirm($code));
        $this->assertSame(['alice@example.com', 'alice.new@example.com'], User::query()->orderBy('id')->pluck('email')->all());
    }

    public function test_a_resend_sends_a_new_link_and_the_old_one_stops_working(): void
    {
        $token = $this->token('alice');
        $this->ask($token, 'alice.new@example.com')->assertOk();
        $first = $this->codeSentTo('alice.new@example.com');
        $this->travel(20)->minutes();
        // The session's token may not last that long; a new one is the same account's.
        $token = (string) $this->signIn('alice@example.com')->json('jwt');

        $answer = $this->resend($token)->assertOk()->assertJsonPath('data.email', 'alice.new@example.com');
        $this->assertEqualsWithDelta(now()->addMinutes(self::LIFETIME_MINUTES)->getTimestamp(), \Carbon\CarbonImmutable::parse((string) $answer->json('data.expiresAt'))->getTimestamp(), 5);
        $second = $this->codeSentTo('alice.new@example.com');

        $this->assertNotSame($first, $second);
        $this->assertCount(1, $this->mailsTo('alice@example.com'));
        $this->refusedLink($this->confirm($first));
        $this->confirm($second)->assertOk();
    }

    public function test_a_resend_with_no_change_waiting_finds_none(): void
    {
        $token = $this->token('alice');
        $this->resend($token)->assertNotFound()->assertJsonPath('error.name', 'NotFoundError');

        $this->ask($token, 'alice.new@example.com')->assertOk();
        $this->travel(self::LIFETIME_MINUTES + 1)->minutes();
        $token = (string) $this->signIn('alice@example.com')->json('jwt');
        $this->resend($token)->assertNotFound();

        $this->ask($token, 'alice.new@example.com')->assertOk();
        $this->as($token)->postJson('/api/auth/change-password', ['currentPassword' => 'password', 'password' => 'a new passphrase', 'passwordConfirmation' => 'a new passphrase'])->assertOk();
        $fresh = (string) $this->signIn('alice@example.com', 'a new passphrase')->json('jwt');
        $this->resend($fresh)->assertNotFound();
        $this->assertCount(2, $this->mailsTo('alice.new@example.com'));
    }

    public function test_a_guest_and_another_account_neither_read_cancel_nor_resend_a_change(): void
    {
        $alice = $this->token('alice');
        $this->ask($alice, 'alice.new@example.com')->assertOk();
        $code = $this->codeSentTo('alice.new@example.com');
        $id = (string) $this->as($alice)->getJson('/api/email-changes')->json('data.0.documentId');
        $mallory = $this->token('mallory');

        $this->ask(null, 'guest@example.com')->assertForbidden();
        $this->resend(null)->assertForbidden();
        $this->as(null)->getJson('/api/email-changes')->assertForbidden();
        $this->as(null)->deleteJson('/api/email-changes/'.$id)->assertForbidden();

        $this->assertSame([], $this->as($mallory)->getJson('/api/email-changes')->assertOk()->json('data'));
        $this->as($mallory)->getJson('/api/email-changes/'.$id)->assertNotFound();
        $this->as($mallory)->deleteJson('/api/email-changes/'.$id)->assertNoContent();
        $this->resend($mallory)->assertNotFound();
        $this->as($mallory)->putJson('/api/email-changes/'.$id, ['data' => ['newEmail' => 'mallory@example.com']])->assertStatus(405);
        $this->as($mallory)->postJson('/api/email-changes', ['data' => ['newEmail' => 'mallory@example.com']])->assertStatus(405);

        $this->assertCount(1, $this->mailsTo('alice.new@example.com'));
        $this->confirm($code)->assertOk()->assertJsonPath('data.email', 'alice.new@example.com');
        $this->assertSame('mallory@example.com', User::query()->where('username', 'mallory')->value('email'));
    }

    public function test_an_account_asks_at_most_its_hourly_number_of_times(): void
    {
        $token = $this->token('alice');
        for ($i = 1; $i < self::PER_HOUR; $i++) {
            $this->ask($token, "new{$i}@example.com")->assertOk();
        }
        $this->resend($token)->assertOk();

        $this->ask($token, 'one.more@example.com')->assertStatus(429)
            ->assertJsonPath('error.name', 'RateLimitError')
            ->assertHeader('Retry-After');
        $this->resend($token)->assertStatus(429);
        $this->assertCount(0, $this->mailsTo('one.more@example.com'));

        $this->travel(61)->minutes();
        $token = (string) $this->signIn('alice@example.com')->json('jwt');
        $this->ask($token, 'one.more@example.com')->assertOk();
    }

    /** @return iterable<string, array{string, int}> */
    public static function pages(): iterable
    {
        foreach (['https://site.example/account/email/', 'http://127.0.0.1:5173/account/email/', 'http://localhost/account/email/', 'http://[::1]:8080/account/email/', 'HTTPS://Site.example:8443/account/email/', 'https://xn--bcher-kva.example/x', 'https://site.example'] as $url) {
            yield $url => [$url, 200];
        }
        // A code sent over plain http could be read on the way: http only to this machine.
        foreach (['http://site.example/account/email/', 'http://127.0.0.2.example/account/email/', 'https://site.example/account/email/?x=1', 'https://site.example/#x', 'https://user:pw@site.example/', 'ftp://site.example/', 'https://bücher.example/x', 'https://site_a.example/x', 'https://site.example/é', 'https://site.example/a\\b', 'https://site.example:/x', 'not a url', ''] as $url) {
            yield $url === '' ? 'none' : $url => [$url, 503];
        }
    }

    #[DataProvider('pages')]
    public function test_a_link_is_made_to_an_https_page_or_to_a_plain_http_one_on_this_machine(string $url, int $status): void
    {
        config(['camis-email-change.url' => $url]);

        $this->ask($this->token('alice'), 'alice.new@example.com')->assertStatus($status);

        // Production refuses to serve with what camis refuses, and with no more: none at all is allowed.
        $problems = DeploymentCheck::problems(static fn (string $key): mixed => $key === 'app.env' ? 'production' : config($key));
        $named = array_filter($problems, static fn (string $problem): bool => str_starts_with($problem, 'CAMIS_EMAIL_CHANGE_URL'));
        $this->assertCount($status === 200 || $url === '' ? 0 : 1, $named);

        $this->assertCount($status === 200 ? 2 : 0, $this->mails());
        $this->assertSame($status === 200 ? 1 : 0, EmailChange::query()->count());
    }

    public function test_the_change_goes_on_though_the_old_address_s_mailbox_refuses_the_notice(): void
    {
        $token = $this->token('alice');
        $logged = [];
        \Illuminate\Support\Facades\Log::listen(function (\Illuminate\Log\Events\MessageLogged $event) use (&$logged): void {
            $logged[] = $event->message.json_encode($event->context);
        });
        Event::listen(static function (MessageSending $sending): void {
            if ($sending->message->getTo()[0]->getAddress() === 'alice@example.com') {
                throw new TransportException('550 no such mailbox alice@example.com');
            }
        });

        $this->ask($token, 'alice.new@example.com')->assertOk();

        $this->assertCount(1, $logged);
        $this->assertStringNotContainsString('@', $logged[0]);
        $this->confirm($this->codeSentTo('alice.new@example.com'))->assertOk();
    }

    public function test_one_address_is_mailed_a_bounded_number_of_times_whoever_asks_and_its_last_link_stays_good(): void
    {
        config(['camis.users_permissions.account_mail_per_hour' => 3]);
        $alice = $this->token('alice');
        $this->ask($alice, 'shared@example.com')->assertOk();
        $this->resend($alice)->assertOk();
        $third = $this->resend($alice)->assertOk();
        $code = $this->codeSentTo('shared@example.com');

        $this->resend($alice)->assertOk()->assertExactJson((array) $third->json());
        $this->ask($this->token('bob'), 'shared@example.com')->assertOk();

        $this->assertCount(3, $this->mailsTo('shared@example.com'));
        $this->confirm($code)->assertOk();
    }

    public function test_a_link_whose_address_another_account_takes_while_it_is_confirmed_is_refused(): void
    {
        $token = $this->token('alice');
        $this->ask($token, 'alice.new@example.com')->assertOk();
        $code = $this->codeSentTo('alice.new@example.com');
        // Another confirmation taking the address between this one's check and its write: the
        // users table's unique address refuses the second write.
        User::updating(function (User $user): void {
            if ($user->email === 'alice.new@example.com' && ! User::query()->where('username', 'bob')->exists()) {
                $this->account('bob')->forceFill(['email' => 'alice.new@example.com'])->save();
            }
        });

        $this->refusedLink($this->confirm($code));

        $this->assertSame('alice@example.com', User::query()->where('username', 'alice')->sole()->email);
    }

    public function test_no_change_is_kept_or_sent_without_the_link_s_address(): void
    {
        config(['camis-email-change.url' => null]);
        $token = $this->token('alice');

        $this->ask($token, 'alice.new@example.com')->assertStatus(503)->assertJsonPath('error.name', 'ServiceUnavailableError');

        $this->assertSame([], $this->mails());
        $this->assertSame(0, EmailChange::query()->count());
    }

    public function test_one_client_address_asks_and_resends_six_times_a_minute_and_tries_ten_links(): void
    {
        $tokens = array_map(fn (int $at): string => $this->token('user'.$at), range(1, 3));
        foreach ([[6, fn (int $at) => $this->ask($tokens[$at % 3], "new{$at}@example.com")], [6, fn (int $at) => $this->resend($tokens[$at % 3])], [10, fn () => $this->confirm(str_repeat('A', 43))]] as [$rate, $send]) {
            for ($at = 1; $at <= $rate; $at++) {
                $this->assertNotSame(429, $send($at)->status());
            }
            $send($rate + 1)->assertStatus(429)->assertHeader('Retry-After');
        }
    }
}
