<?php

declare(strict_types=1);

namespace Tests\Feature;

use Illuminate\Database\Connection;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use PDOException;

/**
 * Makes every statement on one table fail without changing the schema: a rename or a drop would
 * commit the test's transaction on MariaDB and MySQL, leaving the table renamed for the tests after
 * it. The database under test answers a statement of the chosen kind with its own error, and the
 * statement on the table fails with that error, its own SQL and its own bindings, as Laravel would
 * raise it: what a handler might log is all there, so a test can prove it was not logged.
 */
trait FailingStatements
{
    /** The table is gone, as a deployment that did not migrate leaves it: camis answers 503. */
    protected const A_MISSING_TABLE = 'missing table';

    /** A statement the database refuses, not listed as the database being unavailable: 400. */
    protected const A_REFUSED_STATEMENT = 'refused statement';

    /** @var list<array{string, string}> each error's message and the driver's, before a report takes the values out */
    private array $failedStatements = [];

    protected function failStatementsOnTable(string $table, string $failure): void
    {
        // The table by name, quoted by the query builder or bare in hand-written SQL.
        $named = '/(?<!\w)'.preg_quote($table, '/').'(?!\w)/';
        $failing = $failure === self::A_MISSING_TABLE
            ? 'select 1 from '.$table.'_made_missing'
            : 'select from where';
        DB::connection()->beforeExecuting(function (string $query, array $bindings, Connection $connection) use ($named, $failing): void {
            if (preg_match($named, $query) !== 1) {
                return;
            }
            $error = new QueryException($connection->getName(), $query, $connection->prepareBindings($bindings), self::databaseError($connection, $failing));
            $this->failedStatements[] = [$error->getMessage(), (string) $error->getPrevious()?->getMessage()];

            throw $error;
        });
    }

    /**
     * That a statement failed, and its error carried each value: the precondition of a test that
     * the error's detail reached neither the log nor the answer.
     */
    protected function assertAFailedStatementCarried(string ...$values): void
    {
        $this->assertNotEmpty($this->failedStatements, 'no statement on the table ran');
        $messages = implode("\n", array_column($this->failedStatements, 0));
        foreach ($values as $value) {
            $this->assertStringContainsString($value, $messages);
        }
    }

    private static function databaseError(Connection $connection, string $failing): PDOException
    {
        try {
            // In a savepoint of its own: PostgreSQL ignores every later statement of a transaction
            // a statement failed in, and the test's whole run is one transaction.
            $connection->transaction(static fn (): int|false => $connection->getPdo()->exec($failing));
        } catch (PDOException $error) {
            return $error;
        }
        throw new \LogicException('the database ran "'.$failing.'"');
    }
}
