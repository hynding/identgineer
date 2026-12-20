<?php

declare(strict_types=1);

namespace Tests\Feature;

use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

/**
 * The database failures the outage tests provoke leave the schema as it was on every driver: on
 * MariaDB and MySQL a rename or a drop commits the test's transaction, so the table stays renamed
 * for every later test and the transaction's rollback fails.
 */
final class FailingStatementsTest extends TestCase
{
    use FailingStatements;
    use RefreshDatabase;

    public function test_a_table_made_missing_fails_its_statements_and_no_others(): void
    {
        DB::table('pages')->insert(['document_id' => 'p1', 'title' => 'T', 'slug' => 't', 'created_at' => now(), 'updated_at' => now()]);
        $this->failStatementsOnTable('pages', self::A_MISSING_TABLE);
        try {
            DB::table('pages')->count();
            $this->fail('the statement ran');
        } catch (QueryException $error) {
            $this->assertContains((string) ($error->errorInfo[0] ?? ''), ['42S02', '42P01', 'HY000']);
        }
        $this->assertSame(0, DB::table('users')->count());
    }

    public function test_the_failure_carries_the_statements_own_sql_and_bindings(): void
    {
        $this->failStatementsOnTable('pages', self::A_MISSING_TABLE);
        try {
            DB::table('pages')->where('slug', 'a-slug')->first();
            $this->fail('the statement ran');
        } catch (QueryException $error) {
            $this->assertStringContainsString('pages', $error->getSql());
            $this->assertSame(['a-slug'], $error->getBindings());
            $this->assertStringContainsString('a-slug', $error->getMessage());
        }
        $this->assertAFailedStatementCarried('a-slug');
    }

    public function test_a_refused_statement_is_not_a_missing_table(): void
    {
        $this->failStatementsOnTable('pages', self::A_REFUSED_STATEMENT);
        try {
            DB::table('pages')->count();
            $this->fail('the statement ran');
        } catch (QueryException $error) {
            $this->assertNotContains((string) ($error->errorInfo[0] ?? ''), ['42S02', '42P01']);
            $this->assertStringNotContainsString('no such table', (string) ($error->errorInfo[2] ?? ''));
        }
    }

    public function test_the_schema_is_untouched(): void
    {
        $tables = Schema::getTableListing();
        $this->failStatementsOnTable('events', self::A_MISSING_TABLE);
        $this->assertSame(1, DB::transactionLevel());
        $this->assertSame($tables, Schema::getTableListing());
    }
}
