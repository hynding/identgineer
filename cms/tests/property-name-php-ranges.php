<?php

declare(strict_types=1);

// strapi-php's check of a property's name over every scalar code point alone, with plain PHP, for
// invisible-name-table.test.ts: the code points it refuses, as inclusive ranges.
foreach (['InvisibleNameTable', 'PropertyNames'] as $class) {
    $path = __DIR__.'/../protected/app/Accounts/'.$class.'.php';
    if (is_file($path)) {
        require $path;
    }
}

use App\Accounts\PropertyNames;

$ranges = [];
for ($point = 0; $point <= 0x10FFFF; $point++) {
    if ($point >= 0xD800 && $point <= 0xDFFF) {
        continue;
    }
    if (PropertyNames::isVisible(mb_chr($point, 'UTF-8'))) {
        continue;
    }
    $last = count($ranges) - 1;
    if ($last >= 0 && $ranges[$last][1] === $point - 1) {
        $ranges[$last][1] = $point;
    } else {
        $ranges[] = [$point, $point];
    }
}
echo json_encode($ranges, JSON_THROW_ON_ERROR);
