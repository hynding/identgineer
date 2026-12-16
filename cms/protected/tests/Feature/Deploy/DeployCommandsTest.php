<?php

declare(strict_types=1);

namespace Tests\Feature\Deploy;

use Illuminate\Process\PendingProcess;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Str;
use PDO;
use Tests\TestCase;

/**
 * The two Artisan commands the deploy runs in a new backend release before it is switched to
 * (scripts/deploy, docs/DEPLOY.md): identgineer:deployment-check, which fails while production would
 * refuse every request, naming each setting and never its value, and identgineer:backup-database,
 * which writes the database to storage/app/backups before the migrations run.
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
        foreach (glob($this->storage.'/app/backups/*') ?: [] as $file) {
            unlink($file);
        }
        @rmdir($this->storage.'/app/backups');
        @rmdir($this->storage.'/app');
        @rmdir($this->storage);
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

    public function test_a_mysql_database_is_dumped_with_the_password_in_the_environment_only(): void
    {
        Process::fake();
        $password = Str::random(16);
        config([
            'database.default' => 'mysql',
            'database.connections.mysql' => [
                'driver' => 'mysql', 'host' => 'db.internal', 'port' => '3306', 'database' => 'cms',
                'username' => 'cms_user', 'password' => $password, 'unix_socket' => '',
            ],
        ]);

        $this->artisan('identgineer:backup-database', ['release' => self::RELEASE])->assertExitCode(0);

        $file = $this->storage.'/app/backups/database-'.self::RELEASE.'.sql';
        Process::assertRan(fn (PendingProcess $process): bool => $process->command === [
            'mysqldump', '--single-transaction', '--quick', '--routines', '--triggers', '--no-tablespaces',
            '--host=db.internal', '--port=3306', '--user=cms_user', '--result-file='.$file, '--', 'cms',
        ] && $process->environment === ['MYSQL_PWD' => $password]);
    }

    public function test_a_postgres_database_is_dumped_with_the_password_in_the_environment_only(): void
    {
        Process::fake();
        $password = Str::random(16);
        config([
            'database.default' => 'pgsql',
            'database.connections.pgsql' => [
                'driver' => 'pgsql', 'host' => 'db.internal', 'port' => '5432', 'database' => 'cms',
                'username' => 'cms_user', 'password' => $password,
            ],
        ]);

        $this->artisan('identgineer:backup-database', ['release' => self::RELEASE])->assertExitCode(0);

        $file = $this->storage.'/app/backups/database-'.self::RELEASE.'.dump';
        Process::assertRan(fn (PendingProcess $process): bool => $process->command === [
            'pg_dump', '--format=custom', '--no-owner', '--host=db.internal', '--port=5432',
            '--username=cms_user', '--file='.$file, '--', 'cms',
        ] && $process->environment === ['PGPASSWORD' => $password]);
    }

    public function test_a_failed_dump_fails_the_command_and_leaves_no_partial_file(): void
    {
        Process::fake(['*' => Process::result(errorOutput: 'Access denied', exitCode: 2)]);
        config([
            'database.default' => 'mysql',
            'database.connections.mysql' => [
                'driver' => 'mysql', 'host' => 'db.internal', 'port' => '3306', 'database' => 'cms',
                'username' => 'cms_user', 'password' => 'x', 'unix_socket' => '',
            ],
        ]);

        $this->artisan('identgineer:backup-database', ['release' => self::RELEASE])->assertExitCode(1);

        $this->assertFileDoesNotExist($this->storage.'/app/backups/database-'.self::RELEASE.'.sql');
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
