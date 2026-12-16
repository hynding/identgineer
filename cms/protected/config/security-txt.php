<?php

declare(strict_types=1);

/*
 * The API host's security.txt (App\Security\SecurityTxt): the site's contact and expiry, which
 * cms/tests/security-txt.test.ts holds to apps/site/scripts/security-txt.ts, so renewing or
 * replacing them there fails that test until they are changed here too (docs/GOING-LIVE.md).
 */

return [
    'contact' => 'mailto:security@identgineer.example',
    'expires' => '2027-06-30T00:00:00.000Z',
];
