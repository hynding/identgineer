<?php

declare(strict_types=1);

namespace App\Deploy;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Process;
use Throwable;

/**
 * Run by the deploy before it migrates (docs/DEPLOY.md, "Restoring the database"): writes the
 * database to storage/app/backups/database-<release>.<sqlite|sql|dump>, a folder only the account
 * can read, outside every folder the web server serves. SQLite is copied whole with VACUUM INTO (a
 * database file not made yet, on a first deploy, has nothing to back up); MySQL and MariaDB are
 * dumped with mysqldump, given the password in an options file only the account can read, removed
 * at once; PostgreSQL with pg_dump, given it the same way in a password file. No password is ever
 * on a command line or in an environment. A backup is never written over, and a failed copy or dump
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
        if ($extension === 'sqlite' && ! $this->sqliteExists($connection)) {
            $this->info('The SQLite database is not there yet: nothing to back up.');

            return self::SUCCESS;
        }
        $error = match ($extension) {
            'sqlite' => $this->copySqlite($name, $connection, $file),
            'sql' => $this->dumpMysql($connection, $directory, $release, $file),
            'dump' => $this->dumpPostgres($connection, $directory, $release, $file),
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
    private function sqliteExists(array $connection): bool
    {
        $database = self::setting($connection, 'database');

        return $database === '' || $database === ':memory:' || is_file($database);
    }

    /** @param  array<string, mixed>  $connection */
    private function copySqlite(string $name, array $connection, string $file): ?string
    {
        $database = self::setting($connection, 'database');
        if ($database === '' || $database === ':memory:') {
            return 'the database is in memory, so there is nothing to keep';
        }
        try {
            DB::connection($name)->statement('VACUUM INTO ?', [$file]);
        } catch (Throwable $error) {
            return 'SQLite could not copy it ('.$error::class.')';
        }

        return null;
    }

    /**
     * mysqldump, given the password in an options file of its own (MYSQL_PWD is deprecated, and any
     * process of the account can read another's environment), which is removed whatever happens.
     *
     * @param  array<string, mixed>  $connection
     */
    private function dumpMysql(array $connection, string $directory, string $release, string $file): ?string
    {
        $password = self::setting($connection, 'password');
        $options = "{$directory}/.mysql-{$release}.cnf";

        return $this->withPasswordFile($password, $options, "[client]\npassword=\"".addcslashes($password, '\\"')."\"\n", fn (): ?string => $this->dump([
            'mysqldump', '--defaults-extra-file='.$options,
            '--single-transaction', '--quick', '--routines', '--triggers', '--no-tablespaces',
            ...$this->mysqlTarget($connection),
            '--result-file='.$file, '--', self::setting($connection, 'database'),
        ], []));
    }

    /**
     * pg_dump, given the password in a password file of its own that matches any server, database and
     * user (PostgreSQL advises against PGPASSWORD, as other processes of the account can read it).
     *
     * @param  array<string, mixed>  $connection
     */
    private function dumpPostgres(array $connection, string $directory, string $release, string $file): ?string
    {
        $password = self::setting($connection, 'password');
        $passfile = "{$directory}/.pgpass-{$release}";

        return $this->withPasswordFile($password, $passfile, '*:*:*:*:'.addcslashes($password, '\\:')."\n", fn (): ?string => $this->dump([
            'pg_dump', '--format=custom', '--no-owner', '--no-password',
            '--host='.self::setting($connection, 'host'),
            '--port='.self::setting($connection, 'port'),
            '--username='.self::setting($connection, 'username'),
            '--file='.$file, '--', self::setting($connection, 'database'),
        ], ['PGPASSFILE' => $passfile]));
    }

    /**
     * Writes the password file only the account can read, runs the dump, and removes the file
     * whatever happens. Neither file format can carry a control character.
     *
     * @param  callable(): ?string  $dump
     */
    private function withPasswordFile(string $password, string $path, string $content, callable $dump): ?string
    {
        if (preg_match('/[\x00-\x1f\x7f]/', $password) === 1) {
            return 'the password holds a control character, which a password file cannot carry';
        }
        $previous = umask(0077);
        try {
            $handle = fopen($path, 'x');
            if ($handle === false) {
                return 'the password file could not be made';
            }
            fwrite($handle, $content);
            fclose($handle);
            chmod($path, 0600);

            return $dump();
        } finally {
            umask($previous);
            if (is_file($path)) {
                unlink($path);
            }
        }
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
