<?php

declare(strict_types=1);

// strapi-php's address check over a list of values, with plain PHP, for email-address-parity.test.ts
// to compare with Strapi's answer for each.
require __DIR__.'/../protected/app/Accounts/EmailChanges.php';

use App\Accounts\EmailChanges;

$values = json_decode((string) file_get_contents($argv[1]), true, flags: JSON_THROW_ON_ERROR);
echo json_encode(
    array_map(fn (string $value) => EmailChanges::normalAddress($value), $values),
    JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE,
);
