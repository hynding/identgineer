<?php

declare(strict_types=1);

namespace App\Deploy;

use Illuminate\Foundation\Http\Events\RequestHandled;

/**
 * Names, on the health route's answer alone, the folder of the release whose code answered
 * (basename(base_path()), resolved from the files that ran). The deploy's health check compares it
 * with the release it switched to (scripts/deploy/deploy.ts): under PHP-FPM or LiteSpeed, PHP's
 * realpath cache and OPcache keep running the old release a while after `current` moves, and a 204
 * from the old release proves nothing about the new one. It names nothing else: a release id is a
 * time and seven characters of a public commit.
 */
final class ReleaseHeader
{
    public const NAME = 'Identgineer-Release';

    public function handle(RequestHandled $event): void
    {
        if ($event->request->is('api/_health')) {
            $event->response->headers->set(self::NAME, basename(base_path()));
        }
    }
}
