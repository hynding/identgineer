<?php

declare(strict_types=1);

namespace App\Hooks;

use App\Hooks\Contracts\LimitPropertiesPerOwnerMiddleware;
use App\Models\Property;
use App\Models\User;
use Closure;
use Illuminate\Contracts\Cache\LockTimeoutException;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use PDOException;
use Symfony\Component\HttpFoundation\Response;

/**
 * Ring 2 middleware — hand-written, from the seed camis wrote. Runs around Property's create route
 * (CamisRouteHooks), after its policies and before the controller. An account holds at most MAX
 * properties: each holds a key that takes events, so the limit bounds what one account can make
 * the CMS store and check, and keeps every property on one page of the content API
 * (CAMIS_REST_MAX_LIMIT). One owner's creates are taken one at a time under a cache lock, so two
 * sent at once cannot both pass the count; the lock holds across PHP processes on a shared cache
 * store (the database, Redis; the file store on one host).
 */
final class LimitPropertiesPerOwner implements LimitPropertiesPerOwnerMiddleware
{
    /** At most this many properties an account owns: the CMS's page size, so one page lists them. */
    public const MAX = 25;

    private const LOCK_SECONDS = 10;

    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        // A caller without a user (an API token) is left to the route's own checks.
        if (! $user instanceof User) {
            return $next($request);
        }
        $owner = $user->getKey();
        $lock = Cache::lock('limit-properties-per-owner:'.$owner, self::LOCK_SECONDS);
        try {
            $lock->block(self::LOCK_SECONDS);
            $held = Property::query()->where('owner_id', $owner)->count();
        } catch (QueryException|PDOException|LockTimeoutException $error) {
            $lock->release();
            Log::error('LimitPropertiesPerOwner: the database failed ('.class_basename($error).'); answered 503');

            return self::refusal(503, 'ServiceUnavailableError', 'Service Unavailable');
        }
        try {
            if ($held >= self::MAX) {
                return self::refusal(409, 'ConflictError', 'An account holds at most '.self::MAX.' properties');
            }

            // The create's own failures are the route's to answer, so they pass through untouched.
            return $next($request);
        } finally {
            $lock->release();
        }
    }

    private static function refusal(int $status, string $name, string $message): JsonResponse
    {
        return new JsonResponse(
            ['data' => null, 'error' => ['status' => $status, 'name' => $name, 'message' => $message, 'details' => (object) []]],
            $status,
        );
    }
}
