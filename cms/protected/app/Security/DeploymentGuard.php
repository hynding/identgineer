<?php

declare(strict_types=1);

namespace App\Security;

use Illuminate\Contracts\Foundation\Application;

/**
 * Applies DeploymentCheck when the app boots. In production, debug is turned off at once whatever
 * APP_DEBUG says, so neither an error nor the refusal can show the app's insides, and while any
 * problem stands RefuseUnsafeDeployment answers every request with a plain 503 and logs which settings to
 * fix (never their values). Artisan still runs, so the settings can be fixed and checked.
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
        if ($app->environment('production') && config('app.debug') === true) {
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
