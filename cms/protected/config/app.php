<?php

use App\Security\DeploymentCheck;
use App\Testing\ProviderThatFailsToRegister;
use Illuminate\Support\ServiceProvider;

/*
 * Laravel's config/app.php, which camis does not write, with changes kept here so they survive a
 * fresh scaffold. Debug is read before any provider registers, so it is on only in a development
 * environment (DeploymentCheck::DEVELOPMENT_ENVIRONMENTS) whatever APP_DEBUG says, and a package's
 * provider that fails to register never answers with Laravel's debug page; what APP_DEBUG asked for
 * is kept, for the production check to refuse, and so is a setting's earlier name. And the live
 * contract's provider that fails to register (cms/scripts/live-backend.js), never set in a
 * deployment. Every other value is Laravel 12's own.
 */
return [

    'name' => env('APP_NAME', 'Laravel'),

    'env' => env('APP_ENV', 'production'),

    'debug' => ! DeploymentCheck::isProduction(env('APP_ENV', 'production')) && (bool) env('APP_DEBUG', false),

    // What APP_DEBUG asks for, which production refuses to serve with until it is fixed.
    'requested_debug' => (bool) env('APP_DEBUG', false),

    // The name CAMIS_EMAIL_CHANGE_URL had, which production refuses to serve with alone.
    'earlier_email_change_url' => env('IDG_EMAIL_CHANGE_URL'),

    'url' => env('APP_URL', 'http://localhost'),

    'timezone' => 'UTC',

    'locale' => env('APP_LOCALE', 'en'),

    'fallback_locale' => env('APP_FALLBACK_LOCALE', 'en'),

    'faker_locale' => env('APP_FAKER_LOCALE', 'en_US'),

    'cipher' => 'AES-256-CBC',

    'key' => env('APP_KEY'),

    'previous_keys' => [
        ...array_filter(
            explode(',', (string) env('APP_PREVIOUS_KEYS', ''))
        ),
    ],

    'maintenance' => [
        'driver' => env('APP_MAINTENANCE_DRIVER', 'file'),
        'store' => env('APP_MAINTENANCE_STORE', 'database'),
    ],

    // Laravel's own providers (its default when this key is absent), and the live contract's.
    'providers' => ServiceProvider::defaultProviders()->merge(
        env('IDENTGINEER_FAIL_WHILE_REGISTERING') === true ? [ProviderThatFailsToRegister::class] : [],
    )->toArray(),

];
