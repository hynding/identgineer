<?php

declare(strict_types=1);

namespace App\Hooks;

use App\Hooks\Contracts\RotateIngestKeyEndpoint;
use App\Models\Property;
use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use PDOException;

/**
 * Ring 2 endpoint — hand-written, from the seed camis wrote. POST /api/properties/:id/ingest-key,
 * not public: camis' route has checked the caller's credentials, the declared throttle and that the
 * caller's role lists the endpoint (roles.json: authenticated only) before this runs.
 *
 * Replaces the property's ingest key with a new one from IssueIngestKey::newKey and answers it. The
 * body is never read, so a client cannot choose the key. A caller without a user (an API token) is
 * 403; one update asks for the property by its document id and the caller as owner, so a property
 * that does not exist and one that is someone else's are both 404, with the same body, and neither
 * changes. The update is the Eloquent query builder's, which no model event sees; it still sets
 * updated_at, as Strapi sets updatedAt. Every answer carries
 * Cache-Control: no-store. A database failure is 503, logged by the error's class alone: its message
 * holds the query and its bindings, the new key among them.
 */
final class RotateIngestKey implements RotateIngestKeyEndpoint
{
    // What a document id is made of on both targets; anything else names no property.
    private const DOCUMENT_ID = '/^[A-Za-z0-9_-]{1,128}$/';

    public function handle(Request $request): mixed
    {
        $user = $request->user();
        if (! $user instanceof User) {
            return self::refusal(403, 'ForbiddenError', 'Forbidden');
        }
        $documentId = $request->route('id');
        if (! is_string($documentId) || preg_match(self::DOCUMENT_ID, $documentId) !== 1) {
            return self::refusal(404, 'NotFoundError', 'Not Found');
        }
        $key = IssueIngestKey::newKey();
        try {
            $updated = Property::query()
                ->where('document_id', $documentId)
                ->where('owner_id', $user->getKey())
                ->update(['ingest_key' => $key]);
        } catch (QueryException|PDOException $error) {
            Log::error('RotateIngestKey: the database failed ('.class_basename($error).'); answered 503');

            return self::refusal(503, 'ServiceUnavailableError', 'Service Unavailable');
        }
        if ($updated === 0) {
            return self::refusal(404, 'NotFoundError', 'Not Found');
        }

        return new JsonResponse(
            ['data' => ['propertyId' => $documentId, 'ingestKey' => $key]],
            200,
            ['Cache-Control' => 'no-store'],
        );
    }

    private static function refusal(int $status, string $name, string $message): JsonResponse
    {
        return new JsonResponse(
            ['data' => null, 'error' => ['status' => $status, 'name' => $name, 'message' => $message, 'details' => (object) []]],
            $status,
            ['Cache-Control' => 'no-store'],
        );
    }
}
