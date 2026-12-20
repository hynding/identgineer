<?php

declare(strict_types=1);

// Runs strapi-php's production check (cms/protected/app/Security/DeploymentCheck.php) with plain
// PHP, outside a Laravel app, on each settings object of a JSON file (configuration keys as Laravel
// names them, such as app.key), and prints what it refused in each as JSON for
// deployment-check.test.ts. Usage: php deployment-check.php <cases.json>

require __DIR__.'/../protected/app/Security/DeploymentCheck.php';
require __DIR__.'/../protected/app/Accounts/EmailChanges.php';

use App\Security\DeploymentCheck;

$cases = json_decode((string) file_get_contents($argv[1]), true, 512, JSON_THROW_ON_ERROR);

$answers = array_map(
    static fn (array $settings): array => DeploymentCheck::problems(
        static fn (string $key): mixed => $settings[$key] ?? null,
    ),
    $cases,
);

echo json_encode($answers, JSON_THROW_ON_ERROR);
