<?php

declare(strict_types=1);

// strapi-php's check of a property's name over a list of names, with plain PHP, for
// property-name-strapi.test.ts to compare with Strapi's.
require __DIR__.'/../protected/app/Accounts/InvisibleNameTable.php';
require __DIR__.'/../protected/app/Accounts/PropertyNames.php';

use App\Accounts\PropertyNames;

$names = json_decode((string) file_get_contents($argv[1]), true, flags: JSON_THROW_ON_ERROR);
echo json_encode([
    'visible' => array_map(fn (string $name) => PropertyNames::isVisible($name), $names),
    'message' => PropertyNames::INVISIBLE,
], JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
