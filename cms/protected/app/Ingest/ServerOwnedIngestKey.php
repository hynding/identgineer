<?php

declare(strict_types=1);

namespace App\Ingest;

use App\Models\Property;

/**
 * A property's ingest key changes only through RotateIngestKey. The content API's routes drop a key
 * a client sends (DropClientIngestKey), but the admin panel saves the model itself, past those
 * routes: here every model save keeps the stored key, whatever the form sent, and the rest of the
 * change goes through. The rotation and a data import write with the query builder, which no model
 * event sees; a new property's key is issued by IssueIngestKey as it is created.
 *
 * Until camis can declare a field the server owns (hynding/camis#131, item 3), which would also
 * take the field out of the panel's form.
 */
final class ServerOwnedIngestKey
{
    public static function register(): void
    {
        Property::updating(static function (Property $property): void {
            if ($property->isDirty('ingest_key')) {
                $property->ingest_key = $property->getOriginal('ingest_key');
            }
        });
    }
}
