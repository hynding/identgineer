<?php

declare(strict_types=1);

namespace App\Ingest;

use App\Models\Property;

/**
 * A property's ingest key changes only through RotateIngestKey. camis.json declares it
 * `writable: false`, so the content API refuses a body naming it and the admin panel's form shows it
 * disabled; every other model save (the MCP tools, code added later) keeps the stored key here,
 * whatever it was given, and the rest of the change goes through. The rotation and a data import
 * write with the query builder, which no model event sees; a new property's key is issued by
 * IssueIngestKey as it is created.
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
