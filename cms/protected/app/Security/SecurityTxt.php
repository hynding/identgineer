<?php

declare(strict_types=1);

namespace App\Security;

use Symfony\Component\HttpFoundation\Response;

/**
 * /.well-known/security.txt (RFC 9116) on the API host: the site's contact and expiry
 * (config/security-txt.php, held to apps/site/scripts/security-txt.ts by
 * cms/tests/security-txt.test.ts) and this host's own address, from APP_URL, as its canonical one.
 */
final class SecurityTxt
{
    public const PATH = '.well-known/security.txt';

    public function __invoke(): Response
    {
        $text = implode("\n", [
            '# The contact is a placeholder until the site goes live: docs/GOING-LIVE.md.',
            'Contact: '.config('security-txt.contact'),
            'Expires: '.config('security-txt.expires'),
            'Preferred-Languages: en',
            'Canonical: '.rtrim((string) config('app.url'), '/').'/'.self::PATH,
            '',
        ]);

        return new Response($text, Response::HTTP_OK, ['Content-Type' => 'text/plain; charset=utf-8']);
    }
}
