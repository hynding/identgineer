<?php

declare(strict_types=1);

namespace Tests\Feature\Security;

use Tests\TestCase;

/**
 * /.well-known/security.txt on the API host, with the contact and expiry of the site's
 * (config/security-txt.php, which cms/tests/security-txt.test.ts holds to the site's), and the
 * host's own address as its canonical one. The host's root shows no framework page.
 */
final class SecurityTxtTest extends TestCase
{
    public function test_it_answers_the_api_hosts_security_txt(): void
    {
        config(['app.url' => 'https://cms.example.com']);

        $response = $this->get('/.well-known/security.txt');

        $response->assertOk();
        $this->assertSame('text/plain; charset=utf-8', $response->headers->get('Content-Type'));
        $this->assertSame(implode("\n", [
            '# The contact is a placeholder until the site goes live: docs/GOING-LIVE.md.',
            'Contact: '.config('security-txt.contact'),
            'Expires: '.config('security-txt.expires'),
            'Preferred-Languages: en',
            'Canonical: https://cms.example.com/.well-known/security.txt',
            '',
        ]), $response->getContent());
        $this->assertSame('nosniff', $response->headers->get('X-Content-Type-Options'));
        $this->assertFalse($response->headers->has('Set-Cookie'));
    }

    public function test_the_root_shows_no_framework_page(): void
    {
        $response = $this->get('/');

        $response->assertNotFound();
        $this->assertStringNotContainsStringIgnoringCase('laravel', (string) $response->getContent());
    }
}
