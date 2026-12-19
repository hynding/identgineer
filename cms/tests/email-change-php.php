<?php

declare(strict_types=1);

// strapi-php's address check and mail words, with plain PHP, for email-change-strapi.test.ts to
// hold Strapi's to: neither file needs Laravel to load.
require __DIR__.'/../protected/app/Accounts/EmailChanges.php';
require __DIR__.'/../protected/app/Accounts/EmailChangeMail.php';

use App\Accounts\EmailChangeMail;
use App\Accounts\EmailChanges;

$vectors = json_decode((string) file_get_contents($argv[1]), true, flags: JSON_THROW_ON_ERROR);
echo json_encode([
    'addresses' => array_map(fn (array $vector) => EmailChanges::normalAddress($vector['address']), $vectors['addresses']),
    'lifetimeMinutes' => EmailChanges::LIFETIME_MINUTES,
    'perHour' => EmailChanges::PER_HOUR,
    'link' => EmailChangeMail::link('https://site.example/account/email/?code=CODE', 30),
    'taken' => EmailChangeMail::taken(),
    'asked' => EmailChangeMail::asked('new@example.com', 30),
    'changed' => EmailChangeMail::changed('new@example.com'),
], JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
