<?php

declare(strict_types=1);

namespace App\Security;

use Illuminate\Foundation\Http\Events\RequestHandled;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * The response headers of every answer strapi-php sends: the API's, camis' refusals, Laravel's own
 * (a route that does not exist, a wrong method, a CORS preflight), the admin panel's pages and
 * redirects, throttled and failed answers, and an answer to a request the providers failed to boot
 * for. The protected AppServiceProvider listens, as it registers, for Laravel's RequestHandled,
 * which the HTTP kernel announces for every answer, the exception handler's included, just before
 * it is sent: a middleware would miss a failure while the providers boot. The headers it sets
 * replace any an inner layer set. An answer sent before the listener exists (a provider that fails
 * to register before the protected one, a failure before Laravel, the prerendered maintenance
 * page) has the ones public/index.php sent first (sendBeforeTheApp), Cache-Control: no-store among
 * them, which a Cache-Control Laravel gives that answer joins.
 *
 * - X-Content-Type-Options, Referrer-Policy, Strict-Transport-Security (the site's value, two years,
 *   without includeSubDomains or preload: docs/GOING-LIVE.md), X-Frame-Options and
 *   Permissions-Policy (camis' default) on every answer.
 * - Cross-Origin-Resource-Policy: same-origin, which binds what another origin's page loads without
 *   CORS: an image, a script, and a beacon (navigator.sendBeacon is a no-cors request, which CORS
 *   does not govern). An answer for every origin (Access-Control-Allow-Origin: *, the ingestion
 *   endpoint's, its refusals and throttling included) is cross-origin instead, so a tracked site's
 *   beacon is not reported blocked; the site calls the API with fetch, which CORS governs.
 * - Content-Security-Policy: an HTML page (the admin panel, an error page) frames nothing in and is
 *   framed by nothing, posts forms only to its own origin and loads no plugin; scripts and styles
 *   stay open, since Filament and Livewire run inline scripts and Alpine evaluates expressions
 *   (docs/GOING-LIVE.md). Any other answer loads nothing and is framed by nothing.
 * - Cache-Control: no-store, unless the app marked the answer public (a versioned asset): an answer
 *   with a token, an account or an owner's rows is never kept by a browser or a proxy.
 * - CORS headers only for the origin they name: Laravel's CORS answers its one listed origin to any
 *   caller, which no browser lets read but every probe sees. An answer whose CORS depends on the
 *   caller's origin says Vary: Origin, so no cache hands one origin's answer to another.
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

    /**
     * What public/index.php sends before Laravel exists: every answer's headers, the data policy
     * and Cache-Control: no-store, so that an answer PHP gives without Laravel (a fatal error) is
     * never cached. harden() takes them back off once Laravel's response has its own.
     */
    public static function sendBeforeTheApp(): void
    {
        if (headers_sent()) {
            return;
        }
        header_remove('X-Powered-By');
        foreach ([...self::EVERY_ANSWER, 'Content-Security-Policy' => self::DATA_POLICY, 'Cache-Control' => 'no-store'] as $name => $value) {
            header("{$name}: {$value}");
        }
    }

    public function handle(RequestHandled $event): void
    {
        self::harden($event->request, $event->response);
    }

    public static function harden(Request $request, Response $response): Response
    {
        // What PHP itself would send: X-Powered-By, and the headers sendBeforeTheApp sent, which
        // Symfony would send a second of beside the response's own.
        if (! headers_sent()) {
            foreach (['X-Powered-By', 'Content-Security-Policy', 'Cache-Control', ...array_keys(self::EVERY_ANSWER)] as $name) {
                header_remove($name);
            }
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
        if ($response->headers->get('Access-Control-Allow-Origin') === '*') {
            $response->headers->set('Cross-Origin-Resource-Policy', 'cross-origin');
        }

        return $response;
    }

    private static function isPage(Response $response): bool
    {
        return str_starts_with(strtolower((string) $response->headers->get('Content-Type')), 'text/html');
    }

    /**
     * A wildcard answers every origin alike and is kept; a named origin only for that origin, and
     * the answer varies by the caller's origin either way.
     */
    private static function keepCorsToItsOrigin(Request $request, Response $response): void
    {
        $allowed = $response->headers->get('Access-Control-Allow-Origin');
        if ($allowed === null || $allowed === '*') {
            return;
        }
        $varies = array_map('trim', explode(',', strtolower(implode(',', $response->headers->all('Vary')))));
        if (! in_array('origin', $varies, true)) {
            $response->headers->set('Vary', 'Origin', false);
        }
        if ($allowed === $request->headers->get('Origin')) {
            return;
        }
        foreach (self::CORS_HEADERS as $name) {
            $response->headers->remove($name);
        }
    }
}
