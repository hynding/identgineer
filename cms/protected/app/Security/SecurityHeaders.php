<?php

declare(strict_types=1);

namespace App\Security;

use Illuminate\Contracts\Events\Dispatcher;
use Illuminate\Foundation\Http\Events\RequestHandled;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;
use WeakMap;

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
 * - No X-Powered-By, which names PHP's version.
 *
 * camis' own CamisSecurityHeaders (from CamisBootstrap) sets most of these where an answer lacks
 * them, and CORS for its listed origin alone with Vary: Origin; this sets them over any value an
 * inner layer chose, and adds HSTS without CAMIS_HSTS_MAX_AGE, CORP and no-store, which camis does
 * not send.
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

    /**
     * What public/index.php sends before Laravel exists: every answer's headers, the data policy
     * and Cache-Control: no-store, so that an answer made before the protected provider registers
     * is not kept. harden() takes them back off once Laravel's response has its own.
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

    /**
     * The event dispatchers listened on, so that a second call for one adds nothing.
     *
     * @var WeakMap<Dispatcher, true>|null
     */
    private static ?WeakMap $listening = null;

    /**
     * Listens for every answer of the app: from public/index.php as soon as the app exists, before
     * any provider registers (so a provider that fails to register, ahead of the protected one,
     * gets them too, after camis' own CamisBootstrap listener), and from the protected
     * AppServiceProvider for an app not served through it (the tests).
     */
    public static function listen(Dispatcher $events): void
    {
        // Held weakly, by the dispatcher itself: an object id is given again once its object is
        // freed, so a new app's dispatcher could pass for one already listened to.
        self::$listening ??= new WeakMap;
        if (isset(self::$listening[$events])) {
            return;
        }
        self::$listening[$events] = true;
        $events->listen(RequestHandled::class, self::class);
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
        if ($response->headers->get('Access-Control-Allow-Origin') === '*') {
            $response->headers->set('Cross-Origin-Resource-Policy', 'cross-origin');
        }

        return $response;
    }

    private static function isPage(Response $response): bool
    {
        return str_starts_with(strtolower((string) $response->headers->get('Content-Type')), 'text/html');
    }
}
