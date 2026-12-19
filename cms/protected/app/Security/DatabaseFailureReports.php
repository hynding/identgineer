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
 * logged here instead, by the connection, the SQL with its placeholders (string literals written
 * into it left out) and the error codes, and the default report is skipped; the answer is camis'
 * as before. Registered from AppServiceProvider after IngestDatabaseFailures, whose narrower line
 * stays the one logged on the ingestion route. Requests, queued jobs and artisan commands report
 * through the same handler; an exception handler that is not Laravel's has no such hook, so an app
 * serving requests refuses to boot, and an artisan command's (Collision's, in development) is left.
 */
final class DatabaseFailureReports
{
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
                return self::kindOf($link, $error).' on connection "'.$link->getConnectionName().'", '.self::codesOf($link->errorInfo, $link->getCode()).': '.self::withoutLiterals($link->getSql());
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
     * The SQL with each quoted string literal shown as '…': the query builder binds values, but
     * hand-written SQL may hold them. A quote left open hides the rest of the statement.
     */
    private static function withoutLiterals(string $sql): string
    {
        $masked = (string) preg_replace("/'(?:[^'\\\\]|\\\\.|'')*'/s", "\0", $sql);
        $open = strpos($masked, "'");
        $kept = $open === false ? $masked : substr($masked, 0, $open)."\0";

        return str_replace("\0", "'…'", $kept);
    }
}
