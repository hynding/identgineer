<?php

declare(strict_types=1);

namespace Tests\Feature\Accounts;

use Illuminate\Database\SQLiteConnection;

/**
 * SQLite under PostgreSQL's name, once called so: the suite runs on SQLite, and what is sent to
 * PostgreSQL alone is reported as any query is, and sent nowhere.
 */
final class NamedPostgres extends SQLiteConnection
{
    public bool $named = false;

    public function getDriverName(): string
    {
        return $this->named ? 'pgsql' : parent::getDriverName();
    }

    /** @param array<mixed> $bindings */
    public function statement($query, $bindings = []): bool
    {
        if ($this->named && str_starts_with($query, 'SET TRANSACTION')) {
            $this->logQuery($query, $bindings, 0.0);

            return true;
        }

        return parent::statement($query, $bindings);
    }
}
