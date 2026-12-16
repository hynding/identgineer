<?php

declare(strict_types=1);

namespace App\Deploy;

use Illuminate\Console\Command;
use Illuminate\Database\Migrations\Migrator;
use Throwable;

/**
 * Whether the release has migrations to run, for the deploy (docs/DEPLOY.md): exit 2 when any is
 * pending (every one, on a database with no migrations table yet), 0 when none is, and 1 when the
 * database cannot be read, so a deploy stops there rather than go into maintenance mode on a guess.
 * Laravel's `migrate:status --pending` answers 1 both for an error and for a database not migrated
 * yet. Its output names the migrations, never a setting.
 */
final class MigrationsPendingCommand extends Command
{
    public const PENDING = 2;

    protected $signature = 'identgineer:migrations-pending';

    protected $description = 'Exit 2 while a migration is pending, 0 when none is, 1 when the database cannot be read';

    public function handle(): int
    {
        try {
            $migrator = $this->laravel->make('migrator');
            if (! $migrator instanceof Migrator) {
                $this->error('No migrator is bound.');

                return self::FAILURE;
            }
            if (! $migrator->repositoryExists()) {
                $this->line('The migrations table is not there yet: every migration is pending.');

                return self::PENDING;
            }
            $files = $migrator->getMigrationFiles([$this->laravel->databasePath('migrations'), ...$migrator->paths()]);
            $pending = array_values(array_diff(array_keys($files), $migrator->getRepository()->getRan()));
        } catch (Throwable $error) {
            // The class alone: a driver's message can name the host and the user.
            $this->error('The database could not be read ('.$error::class.').');

            return self::FAILURE;
        }
        if ($pending === []) {
            $this->info('No migration is pending.');

            return self::SUCCESS;
        }
        $this->line(count($pending).' migrations are pending: '.implode(', ', $pending).'.');

        return self::PENDING;
    }
}
