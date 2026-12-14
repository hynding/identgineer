<?php

declare(strict_types=1);

namespace App\Security;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response;

/**
 * The response headers of every answer strapi-php sends: the API's, camis' refusals, Laravel's own
 * (a route that does not exist, a wrong method, a CORS preflight), the admin panel's pages and
 * redirects, throttled and failed answers. Prepended to Laravel's global middleware by the protected
 * AppServiceProvider, so it wraps everything else, camis' route middleware included, and sets its
 * headers over any an inner layer set. While DeploymentGuard finds the production configuration
 * unsafe it answers every request with a plain 503 instead.
 *
 * - X-Content-Type-Options, Referrer-Policy, Strict-Transport-Security (the site's value, two years,
 *   without includeSubDomains or preload: docs/GOING-LIVE.md), X-Frame-Options and
 *   Permissions-Policy (camis' default) on every answer.
 * - Cross-Origin-Resource-Policy: same-origin. It binds only what a page loads without CORS (an
 *   image, a script); the site and the tracked sites call the API with fetch or a beacon, which CORS
 *   governs instead, and nothing embeds the API's answers.
 * - Content-Security-Policy: an HTML page (the admin panel, an error page) frames nothing in and is
 *   framed by nothing, posts forms only to its own origin and loads no plugin; scripts and styles
 *   stay open, since Filament and Livewire run inline scripts and Alpine evaluates expressions
 *   (docs/GOING-LIVE.md). Any other answer loads nothing and is framed by nothing.
 * - Cache-Control: no-store, unless the app marked the answer public (a versioned asset): an answer
 *   with a token, an account or an owner's rows is never kept by a browser or a proxy.
 * - CORS headers only for the origin they name: Laravel's CORS answers its one listed origin to any
 *   caller, which no browser lets read but every probe sees.
 * - No X-Powered-By, which names PHP's version.
 */
final class SecurityHeaders
{
    public const EVERY_ANSWER = [
        'X-Content-Type-Options' => 'nosniff',
        'Referrer-Policy' => 'no-referrer',
        'Strict-Transport-Security' => 'max-age=63072000',
        'Cross-Origin-Resource-Policy' => 'same-origin',
        'X-Frame-Options' => 'DENY',
        'Permissions-Policy' => 'accelerometer=(), ambient-light-sensor=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()',
    ];

    public const DATA_POLICY = "default-src 'none'; frame-ancestors 'none'";

    public const PAGE_POLICY = "base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";

    private const CORS_HEADERS = [
        'Access-Control-Allow-Origin',
        'Access-Control-Allow-Credentials',
        'Access-Control-Allow-Methods',
        'Access-Control-Allow-Headers',
        'Access-Control-Expose-Headers',
        'Access-Control-Max-Age',
    ];

    /** Whether this process has logged its refusal: once is enough to name the settings. */
    private static bool $refusalLogged = false;

    public function handle(Request $request, Closure $next): Response
    {
        $guard = app()->bound(DeploymentGuard::class) ? app(DeploymentGuard::class) : null;
        $response = $guard instanceof DeploymentGuard && $guard->refuses()
            ? $this->refusal($guard)
            : $next($request);

        return self::harden($request, $response);
    }

    public static function harden(Request $request, Response $response): Response
    {
        if (function_exists('header_remove') && ! headers_sent()) {
            header_remove('X-Powered-By');
        }
        $response->headers->remove('X-Powered-By');
        foreach (self::EVERY_ANSWER as $name => $value) {
            $response->headers->set($name, $value);
        }
        $response->headers->set('Content-Security-Policy', self::isPage($response) ? self::PAGE_POLICY : self::DATA_POLICY);
        if (! $response->headers->hasCacheControlDirective('public')) {
            $response->headers->set('Cache-Control', 'no-store');
        }
        self::keepCorsToItsOrigin($request, $response);

        return $response;
    }

    private function refusal(DeploymentGuard $guard): Response
    {
        if (! self::$refusalLogged) {
            self::$refusalLogged = true;
            Log::critical('Refusing every request until the production settings are fixed: '.implode('; ', $guard->problems()));
        }

        return new Response('Service Unavailable', Response::HTTP_SERVICE_UNAVAILABLE, ['Content-Type' => 'text/plain; charset=utf-8']);
    }

    private static function isPage(Response $response): bool
    {
        return str_starts_with(strtolower((string) $response->headers->get('Content-Type')), 'text/html');
    }

    /** A wildcard answers every origin alike and is kept; a named origin only for that origin. */
    private static function keepCorsToItsOrigin(Request $request, Response $response): void
    {
        $allowed = $response->headers->get('Access-Control-Allow-Origin');
        if ($allowed === null || $allowed === '*' || $allowed === $request->headers->get('Origin')) {
            return;
        }
        foreach (self::CORS_HEADERS as $name) {
            $response->headers->remove($name);
        }
    }

    /** For a test that boots the guard again in one process. */
    public static function forgetLoggedRefusal(): void
    {
        self::$refusalLogged = false;
    }
}
