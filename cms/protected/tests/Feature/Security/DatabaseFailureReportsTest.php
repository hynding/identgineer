<?php

declare(strict_types=1);

namespace Tests\Feature\Security;

use App\Models\User;
use App\Security\DatabaseFailureReports;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Contracts\Console\Kernel as ConsoleKernel;
use Illuminate\Contracts\Debug\ExceptionHandler;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use PDOException;
use RuntimeException;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;
use Tests\Feature\FailingStatements;
use Tests\TestCase;

/**
 * Laravel's default report logs a failed query's message, which holds the SQL with its bindings
 * substituted and the driver's own message: during an outage that would put addresses and password
 * hashes from an insert into laravel.log. DatabaseFailureReports logs the connection, the SQL with
 * its placeholders and the error codes instead, wherever the failure is reported from.
 */
final class DatabaseFailureReportsTest extends TestCase
{
    use FailingStatements;
    use RefreshDatabase;

    private const ADDRESS = 'carol@example.com';

    /** One line of ours, and nothing after it: no message, no bindings, no trace. */
    private const ONE_LINE = '/\A\[[^\]]+\] \w+\.ERROR: DatabaseFailureReports: %s *\n\z/';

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

    private function logged(): string
    {
        return substr($this->logText(), $this->logLength);
    }

    /** A second account with the first's address, as the database refuses it. */
    private function duplicateAccount(): QueryException
    {
        $first = User::factory()->create(['email' => self::ADDRESS]);
        try {
            // In a savepoint, as PostgreSQL ignores every later statement of a failed transaction.
            DB::transaction(static fn () => User::factory()->create(['email' => self::ADDRESS]));
        } catch (QueryException $error) {
            // The precondition: the error carries the address and the password's hash.
            $this->assertStringContainsString(self::ADDRESS, $error->getMessage());
            $this->assertStringContainsString((string) $first->password, $error->getMessage());

            return $error;
        }
        $this->fail('the database took a second account with the address');
    }

    private function assertNothingOf(QueryException $error): void
    {
        $logged = $this->logged();
        $driverMessage = (string) $error->getPrevious()?->getMessage();
        $this->assertNotSame('', $driverMessage);
        $this->assertStringNotContainsString($driverMessage, $logged);
        foreach ($error->getBindings() as $binding) {
            if (is_string($binding) && strlen($binding) > 3) {
                $this->assertStringNotContainsString($binding, $logged);
            }
        }
    }

    public function test_a_unique_violation_is_logged_with_its_placeholders_not_the_address_or_hash(): void
    {
        $error = $this->duplicateAccount();
        // MariaDB and PostgreSQL quote the value in the driver's own message; SQLite names the column.
        if (DB::connection()->getDriverName() !== 'sqlite') {
            $this->assertStringContainsString(self::ADDRESS, (string) $error->getPrevious()?->getMessage());
        }
        report($error);
        $connection = preg_quote(DB::connection()->getName(), '/');
        $this->assertMatchesRegularExpression(sprintf(self::ONE_LINE, '(?:UniqueConstraintViolation|Query)Exception on connection "'.$connection.'", SQLSTATE 23\d{3} \(driver code \d+\): insert into [^\n]*users[^\n]*values \((?:\?, )+\?\)(?: returning "id")?'), $this->logged());
        $this->assertNothingOf($error);
        $this->assertStringNotContainsString(self::ADDRESS, $this->logged());
    }

    public function test_a_query_failure_inside_another_exception_is_logged_the_same_way(): void
    {
        $error = $this->duplicateAccount();
        // Laravel's view exceptions, among others, repeat the message of the one they wrap.
        report(new RuntimeException('Saving failed: '.$error->getMessage(), 0, $error));
        $this->assertMatchesRegularExpression(sprintf(self::ONE_LINE, '(?:UniqueConstraintViolation|Query)Exception in RuntimeException on connection "[^"]+", SQLSTATE 23\d{3} \(driver code \d+\): insert into [^\n]*'), $this->logged());
        $this->assertNothingOf($error);
    }

    public function test_a_driver_error_outside_a_query_exception_is_logged_by_its_codes(): void
    {
        $error = $this->duplicateAccount();
        $driverError = $error->getPrevious();
        $this->assertInstanceOf(PDOException::class, $driverError);
        report($driverError);
        $this->assertMatchesRegularExpression(sprintf(self::ONE_LINE, 'PDOException, SQLSTATE 23\d{3} \(driver code \d+\)'), $this->logged());
        $this->assertNothingOf($error);
    }

    public function test_string_literals_written_into_the_sql_are_left_out(): void
    {
        $driverError = new PDOException('SQLSTATE[HY000]: General error: 1 no such column');
        $driverError->errorInfo = ['HY000', 1, 'no such column'];
        $error = new QueryException('sqlite', "select * from users where email = '".self::ADDRESS."' and name = 'it''s' and id = ?", [7], $driverError);
        report($error);
        $this->assertMatchesRegularExpression(sprintf(self::ONE_LINE, 'QueryException on connection "sqlite", SQLSTATE HY000 \(driver code 1\): select \* from users where email = \'…\' and name = \'…\' and id = \?'), $this->logged());
        $unterminated = new QueryException('sqlite', "select * from users where email = '".self::ADDRESS, [], $driverError);
        report($unterminated);
        $this->assertStringNotContainsString(self::ADDRESS, $this->logged());
    }

    public function test_other_exceptions_keep_laravels_report(): void
    {
        report(new RuntimeException('a plain failure'));
        $this->assertStringContainsString('a plain failure', $this->logged());
        $this->assertStringNotContainsString('DatabaseFailureReports:', $this->logged());
    }

    public function test_a_failed_registration_answers_as_before_and_logs_no_address(): void
    {
        $this->seed(RolePermissionSeeder::class);
        $this->failStatementsOnTable('users', self::A_REFUSED_STATEMENT);
        $answer = $this->postJson('/api/auth/local/register', ['username' => 'dave', 'email' => 'dave@example.com', 'password' => 'Password1!'])
            ->assertStatus(400)
            ->assertExactJson(['data' => null, 'error' => ['status' => 400, 'name' => 'ValidationError', 'message' => 'Validation failed', 'details' => []]]);
        $this->assertAFailedStatementCarried('users', 'dave@example.com');
        $this->assertMatchesRegularExpression(sprintf(self::ONE_LINE, 'QueryException on connection "[^"]+", SQLSTATE \w+ \(driver code [^)]+\): [^\n]*users[^\n]*\?[^\n]*'), $this->logged());
        foreach ($this->failedStatements as $error) {
            $this->assertNothingOf($error);
        }
        $this->assertStringNotContainsString('dave@example.com', (string) $answer->getContent());
    }

    public function test_a_failure_in_a_console_command_is_logged_the_same_way(): void
    {
        Artisan::command('camis-test:duplicate-account', fn () => DatabaseFailureReportsTest::duplicateAccountUnchecked());
        $output = new BufferedOutput;
        $code = $this->app->make(ConsoleKernel::class)->handle(new ArrayInput(['command' => 'camis-test:duplicate-account']), $output);
        $this->assertSame(1, $code);
        $this->assertMatchesRegularExpression(sprintf(self::ONE_LINE, '(?:UniqueConstraintViolation|Query)Exception on connection "[^"]+", SQLSTATE 23\d{3} \(driver code \d+\): insert into [^\n]*'), $this->logged());
        $this->assertStringNotContainsString(self::ADDRESS, $this->logged());
    }

    public function test_a_failure_in_a_queued_job_is_logged_the_same_way(): void
    {
        config(['queue.default' => 'database']);
        User::factory()->create(['email' => self::ADDRESS]);
        dispatch(static function (): void {
            // In a savepoint, so PostgreSQL still records the failed job.
            DB::transaction(static fn () => User::factory()->create(['email' => 'carol@example.com']));
        });
        $this->artisan('queue:work', ['connection' => 'database', '--once' => true, '--tries' => 1])->assertExitCode(0);
        $this->assertMatchesRegularExpression(sprintf(self::ONE_LINE, '(?:UniqueConstraintViolation|Query)Exception on connection "[^"]+", SQLSTATE 23\d{3} \(driver code \d+\): insert into [^\n]*'), $this->logged());
        $this->assertStringNotContainsString(self::ADDRESS, $this->logged());
    }

    public function test_an_exception_handler_that_is_not_laravels_fails_at_boot_when_serving_requests(): void
    {
        $this->expectException(\LogicException::class);
        $this->expectExceptionMessage('DatabaseFailureReports');
        DatabaseFailureReports::register($this->createMock(ExceptionHandler::class), servesRequests: true);
    }

    public function test_a_console_handler_such_as_collisions_is_left_alone(): void
    {
        $handler = $this->createMock(ExceptionHandler::class);
        $handler->expects($this->never())->method($this->anything());
        DatabaseFailureReports::register($handler, servesRequests: false);
    }

    /** Public, as Artisan binds a command's closure to the command. */
    public static function duplicateAccountUnchecked(): void
    {
        User::factory()->create(['email' => self::ADDRESS]);
        DB::transaction(static fn () => User::factory()->create(['email' => self::ADDRESS]));
    }
}
