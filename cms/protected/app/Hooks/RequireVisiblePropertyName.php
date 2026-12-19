<?php

declare(strict_types=1);

namespace App\Hooks;

use App\Accounts\PropertyNames;
use App\Hooks\Contracts\RequireVisiblePropertyNameMiddleware;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Ring 2 middleware — hand-written. Runs around Property's create and update routes
 * (CamisRouteHooks), after their policies and before the controller: a name with no character a
 * reader sees (PropertyNames) is refused in words. The model's pattern refuses most such names too,
 * but answers with its regular expression.
 */
final class RequireVisiblePropertyName implements RequireVisiblePropertyNameMiddleware
{
    public function handle(Request $request, Closure $next): Response
    {
        $data = $request->json('data');
        $name = is_array($data) ? ($data['name'] ?? null) : null;
        // No name, or one that is not text, is the route's own validation's to answer.
        if (! is_string($name) || PropertyNames::isVisible($name)) {
            return $next($request);
        }

        return new JsonResponse([
            'data' => null,
            'error' => [
                'status' => 400,
                'name' => 'ValidationError',
                'message' => PropertyNames::INVISIBLE,
                'details' => ['errors' => [['path' => ['name'], 'message' => PropertyNames::INVISIBLE, 'name' => 'ValidationError']]],
            ],
        ], 400);
    }
}
