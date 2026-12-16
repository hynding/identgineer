<?php

declare(strict_types=1);

namespace Tests\Feature\Deploy;

use Illuminate\Process\PendingProcess;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Str;
use PDO;
use Tests\TestCase;

/**
 * The Artisan commands the deploy runs in a new backend release before it is switched to
 * (scripts/deploy, docs/DEPLOY.md): identgineer:deployment-check, which fails while production would
 * refuse every request, naming each setting and never its value; identgineer:migrations-pending,
 * which tells pending migrations (2) from none (0) and from a database it cannot read (1); and
 * identgineer:backup-database, which writes the database to storage/app/backups before the
 * migrations run.
 */
final class DeployCommandsTest extends TestCase
{
    private const RELEASE = '20261216T101500Z-0123abc';

    private string $storage;

    protected function setUp(): void
    {
        parent::setUp();
        $this->storage = sys_get_temp_dir().'/deploy-commands-'.Str::random(12);
        mkdir($this->storage.'/app', 0700, true);
        $this->app->useStoragePath($this->storage);
        $this->beforeApplicationDestroyed(fn () => $this->removeStorage());
    }

    private function removeStorage(): void
    {
        foreach ([...glob($this->storage.'/app/backups/{,.}*', GLOB_BRACE) ?: [], ...glob($this->storage.'/app/*.sqlite') ?: []] as $file) {
            if (is_file($file)) {
                unlink($file);
            }
        }
        @rmdir($this->storage.'/app/backups');
        @rmdir($this->storage.'/app');
        @rmdir($this->storage);
    }

    private function useSqliteFile(string $database): void
    {
        DB::purge('backup_source');
        config([
            'database.default' => 'backup_source',
            'database.connections.backup_source' => ['driver' => 'sqlite', 'database' => $database, 'prefix' => '', 'foreign_key_constraints' => true],
        ]);
    }

    /** @return array<string, mixed> */
    private static function mysql(string $password): array
    {
        return [
            'database.default' => 'mysql',
            'database.connections.mysql' => [
                'driver' => 'mysql', 'host' => 'db.internal', 'port' => '3306', 'database' => 'cms',
                'username' => 'cms_user', 'password' => $password, 'unix_socket' => '',
            ],
        ];
    }

    /** @return array<string, mixed> */
    private function soundProduction(): array
    {
        return [
            'app.env' => 'production',
            'app.debug' => false,
            'app.key' => 'base64:'.base64_encode(random_bytes(32)),
            'camis.api_tokens.salt' => Str::random(40),
            'camis.transfer_tokens.salt' => Str::random(40),
            'camis.admin_auth.secret' => Str::random(64),
            'mail.default' => 'sendmail',
            'database.default' => 'sqlite',
            'session.secure' => true,
            'session.http_only' => true,
            'session.same_site' => 'strict',
            'camis.upload.allowed_types' => ['image/png', 'image/jpeg', 'image/webp'],
        ];
    }

    public function test_the_deployment_check_passes_a_sound_production_configuration(): void
    {
        config($this->soundProduction());

        $this->artisan('identgineer:deployment-check')
            ->expectsOutputToContain('production settings are sound')
            ->assertExitCode(0);
    }

    public function test_the_deployment_check_fails_naming_each_setting_and_never_its_value(): void
    {
        $secret = Str::random(20);
        config([...$this->soundProduction(), 'app.debug' => true, 'camis.admin_auth.secret' => $secret]);

        $this->artisan('identgineer:deployment-check')
            ->expectsOutputToContain('APP_DEBUG')
            ->expectsOutputToContain('ADMIN_JWT_SECRET')
            ->doesntExpectOutputToContain($secret)
            ->assertExitCode(1);
    }

    public function test_the_deployment_check_fails_an_app_that_is_not_set_up_as_production(): void
    {
        config([...$this->soundProduction(), 'app.env' => 'local']);

        $this->artisan('identgineer:deployment-check')
            ->expectsOutputToContain('APP_ENV')
            ->assertExitCode(1);
    }

    public function test_a_sqlite_database_is_written_whole_to_the_backups_folder(): void
    {
        $database = $this->storage.'/app/live.sqlite';
        $pdo = new PDO('sqlite:'.$database);
        $pdo->exec('CREATE TABLE pages (title TEXT)');
        $pdo->exec("INSERT INTO pages VALUES ('home')");
        config([
            'database.default' => 'backup_source',
            'database.connections.backup_source' => ['driver' => 'sqlite', 'database' => $database, 'prefix' => ''],
        ]);

        $this->artisan('identgineer:backup-database', ['release' => self::RELEASE])->assertExitCode(0);

        $backup = $this->storage.'/app/backups/database-'.self::RELEASE.'.sqlite';
        $this->assertFileExists($backup);
        $this->assertSame('0600', substr(sprintf('%o', fileperms($backup)), -4));
        $this->assertSame('0700', substr(sprintf('%o', fileperms(dirname($backup))), -4));
        $copy = new PDO('sqlite:'.$backup);
        $this->assertSame([['title' => 'home']], $copy->query('SELECT title FROM pages')->fetchAll(PDO::FETCH_ASSOC));
        unlink($database);
    }

    public function test_a_mysql_database_is_dumped_with_the_password_in_a_file_only_the_account_reads(): void
    {
        $password = 'pa ss"wo\\rd#'.Str::random(8);
        $seen = [];
        Process::fake(function (PendingProcess $process) use (&$seen) {
            $command = (array) $process->command;
            $options = (string) ($command[1] ?? '');
            $file = substr($options, strlen('--defaults-extra-file='));
            $seen = [
                'command' => $command,
                'environment' => $process->environment,
                'mode' => is_file($file) ? substr(sprintf('%o', fileperms($file)), -4) : null,
                'options' => is_file($file) ? file_get_contents($file) : null,
                'file' => $file,
            ];

            return Process::result();
        });
        config(self::mysql($password));

        $this->artisan('identgineer:backup-database', ['release' => self::RELEASE])->assertExitCode(0);

        $backup = $this->storage.'/app/backups/database-'.self::RELEASE.'.sql';
        $options = $this->storage.'/app/backups/.mysql-'.self::RELEASE.'.cnf';
        $this->assertSame([
            'mysqldump', '--defaults-extra-file='.$options, '--single-transaction', '--quick', '--routines',
            '--triggers', '--no-tablespaces', '--host=db.internal', '--port=3306', '--user=cms_user',
            '--result-file='.$backup, '--', 'cms',
        ], $seen['command']);
        $this->assertSame([], $seen['environment']);
        $this->assertSame('0600', $seen['mode']);
        $this->assertSame("[client]\npassword=\"".addcslashes($password, '\\"')."\"\n", $seen['options']);
        $this->assertFileDoesNotExist($options);
    }

    public function test_a_postgres_database_is_dumped_with_the_password_in_a_file_only_the_account_reads(): void
    {
        $password = 'pa:ss\\wo*rd '.Str::random(8);
        $seen = [];
        Process::fake(function (PendingProcess $process) use (&$seen) {
            $file = (string) ($process->environment['PGPASSFILE'] ?? '');
            $seen = [
                'command' => $process->command,
                'environment' => $process->environment,
                'mode' => is_file($file) ? substr(sprintf('%o', fileperms($file)), -4) : null,
                'passfile' => is_file($file) ? file_get_contents($file) : null,
            ];

            return Process::result();
        });
        config([
            'database.default' => 'pgsql',
            'database.connections.pgsql' => [
                'driver' => 'pgsql', 'host' => 'db.internal', 'port' => '5432', 'database' => 'cms',
                'username' => 'cms_user', 'password' => $password,
            ],
        ]);

        $this->artisan('identgineer:backup-database', ['release' => self::RELEASE])->assertExitCode(0);

        $file = $this->storage.'/app/backups/database-'.self::RELEASE.'.dump';
        $passfile = $this->storage.'/app/backups/.pgpass-'.self::RELEASE;
        $this->assertSame([
            'pg_dump', '--format=custom', '--no-owner', '--no-password', '--host=db.internal', '--port=5432',
            '--username=cms_user', '--file='.$file, '--', 'cms',
        ], $seen['command']);
        $this->assertSame(['PGPASSFILE' => $passfile], $seen['environment']);
        $this->assertSame('0600', $seen['mode']);
        $this->assertSame('*:*:*:*:'.addcslashes($password, '\\:')."\n", $seen['passfile']);
        $this->assertFileDoesNotExist($passfile);
    }

    public function test_a_password_postgres_could_not_read_from_its_password_file_is_refused(): void
    {
        Process::fake();
        config([
            'database.default' => 'pgsql',
            'database.connections.pgsql' => ['driver' => 'pgsql', 'database' => 'cms', 'password' => "line\nbreak"],
        ]);

        $this->artisan('identgineer:backup-database', ['release' => self::RELEASE])->assertExitCode(1);

        Process::assertNothingRan();
    }

    public function test_a_failed_dump_fails_the_command_and_leaves_no_partial_file(): void
    {
        $backup = $this->storage.'/app/backups/database-'.self::RELEASE.'.sql';
        // As mysqldump does when the connection drops part way: half a file, and a failure.
        Process::fake(function () use ($backup) {
            file_put_contents($backup, '-- MySQL dump, cut short');

            return Process::result(errorOutput: 'Lost connection', exitCode: 2);
        });
        config(self::mysql('x'));

        $this->artisan('identgineer:backup-database', ['release' => self::RELEASE])->assertExitCode(1);

        $this->assertFileDoesNotExist($backup);
        $this->assertFileDoesNotExist($this->storage.'/app/backups/.mysql-'.self::RELEASE.'.cnf');
    }

    public function test_a_password_mysql_could_not_read_from_its_options_file_is_refused(): void
    {
        Process::fake();
        config(self::mysql("line\nbreak"));

        $this->artisan('identgineer:backup-database', ['release' => self::RELEASE])->assertExitCode(1);

        Process::assertNothingRan();
    }

    public function test_a_backups_folder_already_there_is_made_the_account_s_alone(): void
    {
        mkdir($this->storage.'/app/backups', 0755);
        chmod($this->storage.'/app/backups', 0755);
        Process::fake();
        config(self::mysql('x'));

        $this->artisan('identgineer:backup-database', ['release' => self::RELEASE])->assertExitCode(0);

        clearstatcache();
        $this->assertSame('0700', substr(sprintf('%o', fileperms($this->storage.'/app/backups')), -4));
    }

    public function test_a_sqlite_database_not_made_yet_has_nothing_to_back_up(): void
    {
        $this->useSqliteFile($this->storage.'/app/first.sqlite');

        $this->artisan('identgineer:backup-database', ['release' => self::RELEASE])
            ->expectsOutputToContain('nothing to back up')
            ->assertExitCode(0);

        $this->assertFileDoesNotExist($this->storage.'/app/backups/database-'.self::RELEASE.'.sqlite');
    }

    public function test_a_sqlite_file_that_cannot_be_copied_fails_and_leaves_no_partial_file(): void
    {
        $database = $this->storage.'/app/broken.sqlite';
        file_put_contents($database, str_repeat('not a database ', 100));
        $this->useSqliteFile($database);

        // The class alone, as for the migrations check: a driver's message can name paths.
        $this->artisan('identgineer:backup-database', ['release' => self::RELEASE])
            ->expectsOutputToContain('SQLite could not copy it (Illuminate\Database\QueryException)')
            ->doesntExpectOutputToContain('not a database')
            ->assertExitCode(1);

        $this->assertFileDoesNotExist($this->storage.'/app/backups/database-'.self::RELEASE.'.sqlite');
    }

    public function test_migrations_are_all_pending_on_a_database_with_no_migrations_table(): void
    {
        $database = $this->storage.'/app/fresh.sqlite';
        touch($database);
        $this->useSqliteFile($database);

        $this->artisan('identgineer:migrations-pending')->assertExitCode(2);
    }

    public function test_migrations_are_pending_until_each_has_run(): void
    {
        $database = $this->storage.'/app/migrated.sqlite';
        touch($database);
        $this->useSqliteFile($database);
        $this->artisan('migrate', ['--force' => true])->assertExitCode(0);

        $this->artisan('identgineer:migrations-pending')
            ->expectsOutputToContain('No migration is pending')
            ->assertExitCode(0);

        DB::connection('backup_source')->table('migrations')->orderByDesc('id')->limit(1)->delete();
        $this->artisan('identgineer:migrations-pending')->assertExitCode(2);
    }

    public function test_a_database_it_cannot_read_is_neither_pending_nor_up_to_date(): void
    {
        $this->useSqliteFile($this->storage.'/app/no-such-folder/missing.sqlite');

        $this->artisan('identgineer:migrations-pending')->assertExitCode(1);
    }

    public function test_a_database_it_cannot_read_is_named_by_the_error_class_alone(): void
    {
        $this->useSqliteFile($this->storage.'/app/no-such-folder/missing.sqlite');

        $this->artisan('identgineer:migrations-pending')
            ->doesntExpectOutputToContain('no-such-folder')
            ->assertExitCode(1);
    }

    public function test_a_backup_is_never_written_over(): void
    {
        mkdir($this->storage.'/app/backups', 0700);
        file_put_contents($this->storage.'/app/backups/database-'.self::RELEASE.'.sql', 'earlier');
        Process::fake();
        config(['database.default' => 'mysql', 'database.connections.mysql' => ['driver' => 'mysql', 'database' => 'cms']]);

        $this->artisan('identgineer:backup-database', ['release' => self::RELEASE])->assertExitCode(1);

        Process::assertNothingRan();
        $this->assertSame('earlier', file_get_contents($this->storage.'/app/backups/database-'.self::RELEASE.'.sql'));
    }

    public function test_only_a_release_id_names_a_backup(): void
    {
        Process::fake();
        foreach (['../x', 'a b', '20261216T101500Z-0123abc/..', ''] as $release) {
            $this->artisan('identgineer:backup-database', ['release' => $release])->assertExitCode(1);
        }
        Process::assertNothingRan();
    }

    public function test_an_in_memory_database_is_refused(): void
    {
        config(['database.default' => 'sqlite', 'database.connections.sqlite.database' => ':memory:']);

        $this->artisan('identgineer:backup-database', ['release' => self::RELEASE])->assertExitCode(1);
    }
}
