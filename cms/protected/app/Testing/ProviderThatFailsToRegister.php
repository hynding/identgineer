<?php

declare(strict_types=1);

namespace App\Testing;

use Illuminate\Support\ServiceProvider;
use RuntimeException;

/**
 * For the live contract only (cms/scripts/live-backend.js, IDENTGINEER_FAIL_WHILE_REGISTERING): a
 * provider that throws while it registers, before the protected AppServiceProvider does, as a
 * package's may. Its message names the app's path, which no answer may show.
 */
final class ProviderThatFailsToRegister extends ServiceProvider
{
    public function register(): void
    {
        throw new RuntimeException('A provider failed while registering in '.base_path());
    }
}
