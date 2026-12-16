<?php

declare(strict_types=1);

namespace App\Deploy;

use App\Security\DeploymentCheck;
use Illuminate\Console\Command;

/**
 * Run by the deploy in a new backend release, with the server's shared .env, before anything is
 * switched to it (docs/DEPLOY.md): it fails while production would refuse every request
 * (App\Security\DeploymentCheck, docs/GOING-LIVE.md), naming each setting to fix and never its value,
 * and it fails an app whose APP_ENV would leave it unchecked, since a deployed app runs as production.
 */
final class DeploymentCheckCommand extends Command
{
    protected $signature = 'identgineer:deployment-check';

    protected $description = 'Fail, naming each setting to fix, while production would refuse to serve';

    public function handle(): int
    {
        $environment = config('app.env');
        if (! DeploymentCheck::isProduction($environment)) {
            $this->error('APP_ENV is '.(is_string($environment) ? $environment : 'not set').': a deployed app runs as production (APP_ENV=production).');

            return self::FAILURE;
        }
        $problems = DeploymentCheck::problems(static fn (string $key): mixed => config($key));
        if ($problems === []) {
            $this->info('The production settings are sound.');

            return self::SUCCESS;
        }
        $this->error('Production would refuse every request until these settings are fixed:');
        foreach ($problems as $problem) {
            $this->line('  - '.$problem);
        }

        return self::FAILURE;
    }
}
