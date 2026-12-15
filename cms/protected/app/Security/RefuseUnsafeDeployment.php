<?php

declare(strict_types=1);

namespace App\Security;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response;

/**
 * While DeploymentGuard finds the production configuration unsafe, every request is answered with
 * a plain 503 and nothing else runs. The log names the settings to fix, never their values: once
 * an hour while the problems stay the same, however many requests are refused. PHP keeps nothing
 * from one request to the next, and the cache may be what is broken, so a marker file in
 * storage/framework holds a digest of the problems last logged and its time (one dated in the future
 * is stale, and a link there is replaced, never followed). When it cannot be written, the line is
 * logged once per PHP process instead: once per worker under PHP-FPM or mod_php, but on every
 * request where each runs in a process of its own (CGI). Prepended to Laravel's global
 * middleware by the protected AppServiceProvider, so it runs before any other layer.
 * SecurityHeaders gives the refusal its headers.
 */
final class RefuseUnsafeDeployment
{
    public const LOG_INTERVAL_SECONDS = 3600;

    private const MARKER = 'framework/unsafe-deployment-logged';

    /** The digest of the problems this process logged, for when the marker cannot be written. */
    private static ?string $loggedByThisProcess = null;

    public function handle(Request $request, Closure $next): Response
    {
        $guard = app()->bound(DeploymentGuard::class) ? app(DeploymentGuard::class) : null;
        if (! $guard instanceof DeploymentGuard || ! $guard->refuses()) {
            return $next($request);
        }
        if (self::shouldLog($guard->problems())) {
            Log::critical('Refusing every request until the production settings are fixed: '.implode('; ', $guard->problems()));
        }

        return new Response('Service Unavailable', Response::HTTP_SERVICE_UNAVAILABLE, ['Content-Type' => 'text/plain; charset=utf-8']);
    }

    public static function markerPath(): string
    {
        return storage_path(self::MARKER);
    }

    /** For a test: as if nothing had been logged yet, by any process. */
    public static function forgetLoggedRefusal(): void
    {
        self::$loggedByThisProcess = null;
        if (is_file(self::markerPath())) {
            unlink(self::markerPath());
        }
    }

    /** @param list<string> $problems */
    private static function shouldLog(array $problems): bool
    {
        $digest = hash('sha256', implode("\n", $problems));
        $path = self::markerPath();
        clearstatcache(true, $path);
        $loggedAt = is_file($path) && ! is_link($path) ? filemtime($path) : false;
        $now = time();
        if ($loggedAt !== false && $loggedAt <= $now && $loggedAt > $now - self::LOG_INTERVAL_SECONDS && file_get_contents($path) === $digest) {
            return false;
        }
        if (self::writeMarker($path, $digest)) {
            return true;
        }
        if (self::$loggedByThisProcess === $digest) {
            return false;
        }
        self::$loggedByThisProcess = $digest;

        return true;
    }

    /**
     * Writes a new file beside the marker, never through a link (x fails on any existing name), and
     * renames it over the marker, which replaces a link there rather than its target (and fails on a
     * folder there).
     */
    private static function writeMarker(string $path, string $digest): bool
    {
        $written = $path.'.'.bin2hex(random_bytes(8));
        $file = @fopen($written, 'x');
        if ($file === false) {
            return false;
        }
        $complete = fwrite($file, $digest) === strlen($digest);
        fclose($file);
        if ($complete && @rename($written, $path)) {
            return true;
        }
        @unlink($written);

        return false;
    }
}
