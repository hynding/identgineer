<?php

declare(strict_types=1);

namespace App\Deploy;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Process;

/**
 * Run by the deploy before it migrates (docs/DEPLOY.md, "Restoring the database"): writes the
 * database to storage/app/backups/database-<release>.<sqlite|sql|dump>, a folder only the account
 * can read, outside every folder the web server serves. SQLite is copied whole with VACUUM INTO;
 * MySQL and MariaDB are dumped with mysqldump, PostgreSQL with pg_dump, each given the password in
 * its environment, never on its command line. A backup is never written over, and a failed dump
 * leaves no partial file.
 */
final class BackupDatabaseCommand extends Command
{
    protected $signature = 'identgineer:backup-database {release : The id of the release about to migrate}';

    protected $description = 'Back up the database before the deploy migrates it';

    private const RELEASE = '/^\d{8}T\d{6}Z-[0-9a-f]{7}$/';

    public function handle(): int
    {
        $release = (string) $this->argument('release');
        if (preg_match(self::RELEASE, $release) !== 1) {
            $this->error('The release must be a release id, such as 20261216T101500Z-0123abc.');

            return self::FAILURE;
        }
        $name = (string) config('database.default');
        /** @var array<string, mixed> $connection */
        $connection = (array) config("database.connections.{$name}");
        $driver = $connection['driver'] ?? null;
        $extension = match ($driver) {
            'sqlite' => 'sqlite',
            'mysql', 'mariadb' => 'sql',
            'pgsql' => 'dump',
            default => null,
        };
        if ($extension === null) {
            $this->error('There is no backup for the '.(is_string($driver) ? $driver : 'unknown').' driver: back it up by hand before migrating.');

            return self::FAILURE;
        }
        $directory = storage_path('app/backups');
        if (! is_dir($directory) && ! mkdir($directory, 0700, true) && ! is_dir($directory)) {
            $this->error('The backups folder could not be made.');

            return self::FAILURE;
        }
        chmod($directory, 0700);
        $file = "{$directory}/database-{$release}.{$extension}";
        if (file_exists($file)) {
            $this->error("A backup for {$release} is already there; it is never written over.");

            return self::FAILURE;
        }
        $error = match ($extension) {
            'sqlite' => $this->copySqlite($name, $connection, $file),
            'sql' => $this->dump([
                'mysqldump', '--single-transaction', '--quick', '--routines', '--triggers', '--no-tablespaces',
                ...$this->mysqlTarget($connection),
                '--result-file='.$file, '--', self::setting($connection, 'database'),
            ], ['MYSQL_PWD' => self::setting($connection, 'password')]),
            'dump' => $this->dump([
                'pg_dump', '--format=custom', '--no-owner',
                '--host='.self::setting($connection, 'host'),
                '--port='.self::setting($connection, 'port'),
                '--username='.self::setting($connection, 'username'),
                '--file='.$file, '--', self::setting($connection, 'database'),
            ], ['PGPASSWORD' => self::setting($connection, 'password')]),
        };
        if ($error !== null) {
            if (file_exists($file)) {
                unlink($file);
            }
            $this->error("The backup failed: {$error}");

            return self::FAILURE;
        }
        if (file_exists($file)) {
            chmod($file, 0600);
        }
        $this->info('Backed up the database to storage/app/backups/'.basename($file).'.');

        return self::SUCCESS;
    }

    /** @param  array<string, mixed>  $connection */
    private static function setting(array $connection, string $key): string
    {
        $value = $connection[$key] ?? '';

        return is_scalar($value) ? (string) $value : '';
    }

    /**
     * @param  array<string, mixed>  $connection
     * @return list<string>
     */
    private function mysqlTarget(array $connection): array
    {
        $user = '--user='.self::setting($connection, 'username');
        $socket = self::setting($connection, 'unix_socket');
        if ($socket !== '') {
            return ['--socket='.$socket, $user];
        }

        return ['--host='.self::setting($connection, 'host'), '--port='.self::setting($connection, 'port'), $user];
    }

    /** @param  array<string, mixed>  $connection */
    private function copySqlite(string $name, array $connection, string $file): ?string
    {
        $database = self::setting($connection, 'database');
        if ($database === '' || $database === ':memory:') {
            return 'the database is in memory, so there is nothing to keep';
        }
        DB::connection($name)->statement('VACUUM INTO ?', [$file]);

        return null;
    }

    /**
     * @param  list<string>  $command
     * @param  array<string, string>  $environment
     */
    private function dump(array $command, array $environment): ?string
    {
        $result = Process::env($environment)->timeout(1800)->run($command);

        return $result->successful() ? null : 'exit '.(string) $result->exitCode().': '.trim($result->errorOutput());
    }
}
