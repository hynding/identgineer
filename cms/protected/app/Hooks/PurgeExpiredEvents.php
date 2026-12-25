<?php

declare(strict_types=1);

namespace App\Hooks;

use App\Hooks\Contracts\PurgeExpiredEventsTask;
use App\Models\EmailChange;
use App\Models\Event;
use App\Models\Property;
use Illuminate\Support\Carbon;

/**
 * Ring 2 scheduled task — hand-written, from the seed camis wrote. Runs on the cron schedule
 * "17 3 * * *" (cron calls `php artisan schedule:run`): each property's events older than its
 * retentionDays are deleted, in one statement a property, so no row is loaded. A property whose
 * retentionDays is below 1 (the model allows 1 to 400, so only a row written past it) keeps every
 * event: an unreadable setting never deletes, as on Strapi. The changes of address past their time go
 * too, which no link applies any more and which hold an address in clear: camis deletes them only as
 * an account asks for one. Neither part stops the other, and Laravel reports the one that fails.
 */
final class PurgeExpiredEvents implements PurgeExpiredEventsTask
{
    public function run(): void
    {
        $now = Carbon::now('UTC');
        try {
            EmailChange::query()->where('expires_at', '<=', $now)->delete();
        } finally {
            // An error here is thrown with the one above as its previous, so both are reported.
            self::purgeEvents($now);
        }
    }

    private static function purgeEvents(Carbon $now): void
    {
        Property::query()->select(['id', 'retention_days'])->orderBy('id')->each(static function (Property $property) use ($now): void {
            $days = (int) $property->retention_days;
            if ($days < 1) {
                return;
            }
            Event::query()
                ->where('property_id', $property->getKey())
                ->where('occurred_at', '<', $now->copy()->subDays($days))
                ->delete();
        });
    }
}
