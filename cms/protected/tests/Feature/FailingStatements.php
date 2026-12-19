<?php

declare(strict_types=1);

namespace Tests\Feature;

use Illuminate\Database\Connection;
use Illuminate\Support\Facades\DB;

/**
 * Makes every statement on one table fail with a real error of the database under test, without
 * changing the schema: a rename or a drop would commit the test's transaction on MariaDB and MySQL,
 * leaving the table renamed for the tests after it. Each failing statement is preceded by one the
 * database answers with its own error, which the statement on the table then raises.
 */
trait FailingStatements
{
    /** The table is gone, as a deployment that did not migrate leaves it: camis answers 503. */
    protected const A_MISSING_TABLE = 'missing table';

    /** A statement the database refuses, not listed as the database being unavailable: 400. */
    protected const A_REFUSED_STATEMENT = 'refused statement';

    protected function failStatementsOnTable(string $table, string $failure): void
    {
        // The table by name, quoted by the query builder or bare in hand-written SQL.
        $named = '/(?<!\\w)'.preg_quote($table, '/').'(?!\\w)/';
        $failing = $failure === self::A_MISSING_TABLE
            ? 'select 1 from '.$table.'_made_missing'
            : 'select from where';
        DB::connection()->beforeExecuting(static function (string $query, array $bindings, Connection $connection) use ($named, $failing): void {
            if (preg_match($named, $query) === 1) {
                // In a savepoint of its own: PostgreSQL ignores every later statement of a
                // transaction a statement failed in, and the test's whole run is one transaction.
                $connection->transaction(static fn (): array => $connection->select($failing));
            }
        });
    }
}
