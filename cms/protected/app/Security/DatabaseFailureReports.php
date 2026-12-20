<?php

declare(strict_types=1);

namespace App\Security;

use Illuminate\Contracts\Debug\ExceptionHandler;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Exceptions\Handler;
use Illuminate\Support\Facades\Log;
use LogicException;
use PDOException;
use Throwable;

/**
 * Laravel's default report logs an exception's message and those it wraps: a failed query's holds
 * its SQL with the bindings written in, and the driver's own message, which quotes the refused
 * value on MariaDB and PostgreSQL. During an outage that would put addresses and password hashes
 * from an insert into laravel.log. A failure with a query or driver error anywhere in its chain is
 * logged here instead, by the connection, the SQL with its placeholders (withheld when it may hold
 * literals: statementOf) and the error codes, and the default report is skipped; the answer is camis'
 * as before. Registered from AppServiceProvider after IngestDatabaseFailures, whose narrower line
 * stays the one logged on the ingestion route. Requests, queued jobs and artisan commands report
 * through the same handler; an exception handler that is not Laravel's has no such hook, so an app
 * serving requests refuses to boot, and an artisan command's (Collision's, in development) is left.
 */
final class DatabaseFailureReports
{
    /** The longest statement logged; a query builder's runs far shorter. */
    private const LONGEST = 4000;

    public static function register(ExceptionHandler $handler, bool $servesRequests): void
    {
        if (! $handler instanceof Handler) {
            if (! $servesRequests) {
                return;
            }
            throw new LogicException('DatabaseFailureReports needs Laravel\'s exception handler, not '.$handler::class.': its report of a failed query would log the query\'s values.');
        }
        $handler->reportable(static function (Throwable $error): ?bool {
            $line = self::describe($error);
            if ($line === null) {
                return null;
            }
            Log::error('DatabaseFailureReports: '.$line);

            // False stops the default report, which would log the message and its bindings.
            return false;
        });
    }

    /** The failure's line, or null when no query or driver error is in its chain. */
    private static function describe(Throwable $error): ?string
    {
        $driverError = null;
        for ($link = $error; $link !== null; $link = $link->getPrevious()) {
            if ($link instanceof QueryException) {
                return self::kindOf($link, $error).' on connection "'.$link->getConnectionName().'", '.self::codesOf($link->errorInfo, $link->getCode()).': '.self::statementOf($link->getSql(), $link->getConnectionName());
            }
            $driverError ??= $link instanceof PDOException ? $link : null;
        }

        return $driverError === null ? null : self::kindOf($driverError, $error).', '.self::codesOf($driverError->errorInfo, $driverError->getCode());
    }

    private static function kindOf(Throwable $failure, Throwable $reported): string
    {
        return class_basename($failure).($failure === $reported ? '' : ' in '.class_basename($reported));
    }

    /** @param  array<int, mixed>|null  $errorInfo */
    private static function codesOf(?array $errorInfo, mixed $code): string
    {
        $state = is_string($errorInfo[0] ?? null) ? $errorInfo[0] : (string) $code;
        $driverCode = $errorInfo[1] ?? null;

        return 'SQLSTATE '.$state.(is_int($driverCode) || is_string($driverCode) ? ' (driver code '.$driverCode.')' : '');
    }

    /**
     * The SQL as the query builder writes it, values bound to placeholders, in full; otherwise its
     * first keyword and length alone. No masking of literals reads every dialect reliably (a MySQL
     * string in double quotes, an apostrophe in a comment, a PostgreSQL literal ending in a
     * backslash), so a statement that could hold one is withheld: one holding an apostrophe, a
     * dollar sign (PostgreSQL's dollar quoting), a comment marker, a double quote on MySQL and
     * MariaDB (a string there) or, elsewhere, a double-quoted token not shaped as a name (SQLite
     * takes one it finds no column for as a string), or longer than the cap.
     */
    private static function statementOf(string $sql, ?string $connection): string
    {
        $withheld = static fn (string $reason): string => '[statement withheld: '.$reason.'] '
            .(preg_match('/\A\s*([A-Za-z]+)/', $sql, $keyword) === 1 ? strtolower($keyword[1]) : 'unknown')
            .', '.strlen($sql).' characters';
        if (strlen($sql) > self::LONGEST) {
            return $withheld('longer than '.self::LONGEST.' characters');
        }

        return self::mayHoldLiterals($sql, $connection) ? $withheld('holds a quote, a dollar sign or a comment') : $sql;
    }

    private static function mayHoldLiterals(string $sql, ?string $connection): bool
    {
        foreach (["'", '$', '--', '/*', '#'] as $marker) {
            if (str_contains($sql, $marker)) {
                return true;
            }
        }
        $driver = config('database.connections.'.$connection.'.driver');
        if (in_array($driver, ['mysql', 'mariadb'], true)) {
            return str_contains($sql, '"');
        }

        // What remains once each name in double quotes is taken out must hold no double quote.
        return str_contains((string) preg_replace('/"[A-Za-z_][A-Za-z0-9_]*"/', '', $sql), '"');
    }
}
