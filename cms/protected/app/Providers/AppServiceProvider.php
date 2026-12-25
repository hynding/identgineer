<?php

declare(strict_types=1);

namespace App\Providers;

use App\Accounts\CredentialChanges;
use App\Accounts\PropertyNames;
use App\Deploy\BackupDatabaseCommand;
use App\Deploy\DeploymentCheckCommand;
use App\Deploy\MigrationsPendingCommand;
use App\Deploy\ReleaseHeader;
use App\Ingest\IngestDatabaseFailures;
use App\Ingest\ServerOwnedIngestKey;
use App\Security\DatabaseFailureReports;
use App\Security\DeploymentGuard;
use App\Security\GuardedPublicDisk;
use App\Security\RefuseMisnamedUploads;
use App\Security\RefuseUnsafeDeployment;
use App\Security\SecurityHeaders;
use App\Security\SecurityTxt;
use Illuminate\Contracts\Debug\ExceptionHandler;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Foundation\Http\Events\RequestHandled;
use Illuminate\Foundation\Http\Kernel as HttpKernel;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;

/**
 * The Laravel app's own provider, which camis neither generates nor seeds (Laravel's skeleton has an
 * empty one, first in bootstrap/providers.php). Kept here so it survives a fresh scaffold; inert in
 * the Strapi project, as every PHP file here is.
 */
class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        // As early as a provider can: debug goes off in production before anything else may fail.
        DeploymentGuard::boot($this->app);
        // Registered before any provider boots, so an answer to a failure while they boot has them.
        SecurityHeaders::listen($this->app['events']);
        // The health route names the release that answered, for the deploy's health check.
        Event::listen(RequestHandled::class, ReleaseHeader::class);
        // Before any disk is built: whatever writes to a folder the web server serves is checked.
        GuardedPublicDisk::register($this->app);
    }

    public function boot(): void
    {
        ServerOwnedIngestKey::register();
        PropertyNames::register();
        CredentialChanges::register();
        $handler = $this->app->make(ExceptionHandler::class);
        IngestDatabaseFailures::register($handler, servesRequests: ! $this->app->runningInConsole());
        // After the ingestion route's narrower line, which the first callback to answer keeps.
        DatabaseFailureReports::register($handler, servesRequests: ! $this->app->runningInConsole());
        $kernel = $this->app->make(Kernel::class);
        if ($kernel instanceof HttpKernel) {
            // First of the global middleware: nothing else runs for a refused request.
            $kernel->prependMiddleware(RefuseUnsafeDeployment::class);
            // Before any route reads an uploaded file.
            $kernel->pushMiddleware(RefuseMisnamedUploads::class);
        }
        if (! $this->app->routesAreCached()) {
            Route::get(SecurityTxt::PATH, SecurityTxt::class);
        }
        // What the deploy runs in a new release before switching to it (docs/DEPLOY.md).
        if ($this->app->runningInConsole()) {
            $this->commands([DeploymentCheckCommand::class, MigrationsPendingCommand::class, BackupDatabaseCommand::class]);
        }
    }
}
