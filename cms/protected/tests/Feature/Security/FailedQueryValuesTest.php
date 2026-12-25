<?php

declare(strict_types=1);

namespace Tests\Feature\Security;

use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Contracts\Console\Kernel as ConsoleKernel;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;
use Tests\Feature\FailingStatements;
use Tests\TestCase;

/**
 * A failed query's message holds the SQL with its values, and the driver's own message quotes the
 * refused one: during an outage that would put addresses and password hashes into laravel.log.
 * camis takes them out before a report (App\Support\CamisFailedQueries); held here with this
 * project's providers and reporters in place, wherever the failure is reported from.
 */
final class FailedQueryValuesTest extends TestCase
{
    use FailingStatements;
    use RefreshDatabase;

    private const ADDRESS = 'carol@example.com';

    private int $logLength = 0;

    protected function setUp(): void
    {
        parent::setUp();
        $this->logLength = strlen($this->logText());
    }

    private function logText(): string
    {
        $log = storage_path('logs/laravel.log');

        return is_file($log) ? (string) file_get_contents($log) : '';
    }

    /** That the failed insert was logged by its placeholders, without the address or the hash. */
    private function assertLoggedWithoutValues(): void
    {
        $logged = substr($this->logText(), $this->logLength);
        $this->assertMatchesRegularExpression('/insert into [^\n]*users[^\n]*values \((?:\?, )+\?\)/', $logged);
        $this->assertStringNotContainsString(self::ADDRESS, $logged);
        $this->assertStringNotContainsString((string) User::query()->where('email', self::ADDRESS)->sole()->password, $logged);
    }

    /** A second account with the first's address, as the database refuses it. Public, as Artisan binds a command's closure to the command. */
    public static function duplicateAccount(): void
    {
        User::query()->where('email', self::ADDRESS)->exists() || User::factory()->create(['email' => self::ADDRESS]);
        // In a savepoint, as PostgreSQL ignores every later statement of a failed transaction.
        DB::transaction(static fn () => User::factory()->create(['email' => self::ADDRESS]));
    }

    public function test_a_failed_insert_is_logged_without_its_values_also_inside_another_exception(): void
    {
        try {
            self::duplicateAccount();
            $this->fail('the database took a second account with the address');
        } catch (QueryException $error) {
            // The precondition: the error carries the address.
            $this->assertStringContainsString(self::ADDRESS, $error->getMessage());
            // Laravel's view exceptions, among others, repeat the message of the one they wrap.
            report(new RuntimeException('Saving failed: '.$error->getMessage(), 0, $error));
        }
        $this->assertLoggedWithoutValues();
    }

    public function test_a_failed_registration_answers_and_logs_no_address(): void
    {
        $this->seed(RolePermissionSeeder::class);
        $this->failStatementsOnTable('users', self::A_REFUSED_STATEMENT);
        $answer = $this->postJson('/api/auth/local/register', ['username' => 'dave', 'email' => 'dave@example.com', 'password' => 'Password1!'])
            ->assertStatus(400)
            ->assertExactJson(['data' => null, 'error' => ['status' => 400, 'name' => 'ValidationError', 'message' => 'Validation failed', 'details' => []]]);
        $this->assertAFailedStatementCarried('users', 'dave@example.com');
        $logged = substr($this->logText(), $this->logLength);
        $this->assertStringContainsString('SQLSTATE', $logged);
        $this->assertStringNotContainsString('dave@example.com', $logged.$answer->getContent());
    }

    public function test_a_failure_in_a_console_command_is_logged_without_its_values(): void
    {
        Artisan::command('test:duplicate-account', fn () => FailedQueryValuesTest::duplicateAccount());
        $code = $this->app->make(ConsoleKernel::class)->handle(new ArrayInput(['command' => 'test:duplicate-account']), new BufferedOutput);
        $this->assertSame(1, $code);
        $this->assertLoggedWithoutValues();
    }

    public function test_a_failure_in_a_queued_job_is_logged_without_its_values(): void
    {
        config(['queue.default' => 'database']);
        dispatch(static fn () => FailedQueryValuesTest::duplicateAccount());
        $this->artisan('queue:work', ['connection' => 'database', '--once' => true, '--tries' => 1])->assertExitCode(0);
        $this->assertLoggedWithoutValues();
    }
}
