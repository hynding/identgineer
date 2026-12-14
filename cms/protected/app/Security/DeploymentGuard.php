<?php

declare(strict_types=1);

namespace App\Security;

use Illuminate\Contracts\Foundation\Application;

/**
 * Applies DeploymentCheck when the protected AppServiceProvider registers. While any problem stands,
 * RefuseUnsafeDeployment answers every request with a plain 503 and logs which settings to fix
 * (never their values). Debug is off in production from the moment the configuration is read
 * (protected/config/app.php), before any provider registers; this turns it off again for a
 * configuration that set it otherwise (a cached one, a test). Artisan still runs, so the settings
 * can be fixed and checked.
 */
final class DeploymentGuard
{
    /** @param list<string> $problems */
    private function __construct(private readonly array $problems)
    {
    }

    public static function boot(Application $app): void
    {
        $problems = DeploymentCheck::problems(static fn (string $key): mixed => config($key));
        if (DeploymentCheck::isProduction(config('app.env')) && config('app.debug') === true) {
            config(['app.debug' => false]);
        }
        $app->instance(self::class, new self($problems));
        RefuseUnsafeDeployment::forgetLoggedRefusal();
    }

    public function refuses(): bool
    {
        return $this->problems !== [];
    }

    /** @return list<string> */
    public function problems(): array
    {
        return $this->problems;
    }
}
