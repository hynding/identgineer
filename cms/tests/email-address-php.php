<?php

declare(strict_types=1);

// The address check camis generates for strapi-php over a list of values, with plain PHP, for
// live/email-address-parity.live.test.ts to compare with Strapi's answer for each. The first
// argument is the generated app's folder, the second a JSON file of the values.
require $argv[1].'/app/Support/CamisAccountAddresses.php';

use App\Support\CamisAccountAddresses;

$values = json_decode((string) file_get_contents($argv[2]), true, flags: JSON_THROW_ON_ERROR);
echo json_encode(
    array_map(fn (string $value) => CamisAccountAddresses::stored($value), $values),
    JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE,
);
