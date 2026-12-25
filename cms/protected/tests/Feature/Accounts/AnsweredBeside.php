<?php

declare(strict_types=1);

namespace Tests\Feature\Accounts;

use Closure;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;

/**
 * Answers a request while another process does its own work at one point of it: before a query
 * outside a transaction, or before a transaction. None comes inside one, whose first statement
 * takes the account's row, which the other process waits for.
 */
trait AnsweredBeside
{
    /** What the other process does, once, before the point $at names. */
    private ?Closure $beside = null;

    private int $at = 0;

    private int $points = 0;

    private bool $counting = false;

    /** Called from the test, whose own transaction every query is in. */
    private function watchPoints(): void
    {
        $outside = DB::transactionLevel();
        $point = function () use ($outside): void {
            if ($this->counting && DB::transactionLevel() === $outside && ++$this->points === $this->at) {
                $this->runBeside();
            }
        };
        DB::connection()->beforeExecuting($point);
        DB::connection()->beforeStartingTransaction($point);
    }

    private function runBeside(): void
    {
        $this->counting = false;
        ($this->beside ?? static fn () => null)();
        $this->beside = null;
        $this->counting = true;
    }

    /**
     * What $request answers while another process does $beside before its $at-th point, or once it
     * has answered when it has no more.
     *
     * @param  Closure(): void  $beside
     * @param  Closure(): TestResponse  $request
     */
    private function answeredBeside(Closure $beside, int $at, Closure $request): TestResponse
    {
        [$this->beside, $this->at, $this->points] = [$beside, $at, 0];
        $this->counting = true;
        try {
            return $request();
        } finally {
            $this->runBeside();
            $this->counting = false;
        }
    }

    /**
     * Runs $try with a name for an account and every point to do the other process's work at, until
     * the request has no more.
     *
     * @param  Closure(string, int): void  $try
     */
    private function atEveryPoint(Closure $try): void
    {
        for ($at = 1, $last = 1; $at <= $last; $at++) {
            $try('user'.$at, $at);
            // One past the last point: after the request.
            $last = max($last, $this->points + 1);
        }
        $this->assertGreaterThan(1, $last);
    }
}
