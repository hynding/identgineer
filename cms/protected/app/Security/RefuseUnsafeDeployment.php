<?php

declare(strict_types=1);

namespace App\Security;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response;

/**
 * While DeploymentGuard finds the production configuration unsafe, every request is answered with
 * a plain 503 and nothing else runs; the log names the settings to fix, once per process, never
 * their values. Prepended to Laravel's global middleware by the protected AppServiceProvider, so
 * it runs before any other layer. SecurityHeaders gives the refusal its headers.
 */
final class RefuseUnsafeDeployment
{
    private static bool $logged = false;

    public function handle(Request $request, Closure $next): Response
    {
        $guard = app()->bound(DeploymentGuard::class) ? app(DeploymentGuard::class) : null;
        if (! $guard instanceof DeploymentGuard || ! $guard->refuses()) {
            return $next($request);
        }
        if (! self::$logged) {
            self::$logged = true;
            Log::critical('Refusing every request until the production settings are fixed: '.implode('; ', $guard->problems()));
        }

        return new Response('Service Unavailable', Response::HTTP_SERVICE_UNAVAILABLE, ['Content-Type' => 'text/plain; charset=utf-8']);
    }

    /** For a test that boots the guard again in one process. */
    public static function forgetLoggedRefusal(): void
    {
        self::$logged = false;
    }
}
