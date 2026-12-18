<?php

declare(strict_types=1);

namespace Tests\Feature\Security;

use App\Models\AdminUser;
use App\Models\File;
use App\Security\GuardedPublicDisk;
use App\Support\StrapiImport;
use App\Support\StrapiUpload;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Filesystem\FilesystemManager;
use Illuminate\Http\File as LocalFile;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\File as Files;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use ReflectionMethod;
use Tests\TestCase;

/**
 * Whoever writes to a folder the web server serves (public/uploads, camis' upload disk by default,
 * and storage/app/public, which storage:link publishes), nothing lands there that a server could send
 * as other than it is: a host's configuration (.htaccess, .user.ini, web.config), a page, an SVG, a
 * script, or an image under another name. An import (strapi:import, the admin's Data Transfer, a
 * push transfer) writes an archive's files there with no upload request to refuse, so the disk
 * itself refuses them (App\Security\GuardedPublicDisk): the file is skipped and logged, the rest of
 * the import goes on.
 */
final class ImportedAssetsTest extends TestCase
{
    use RefreshDatabase;

    /** A one-pixel PNG. */
    private const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    private string $public;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        $this->public = sys_get_temp_dir().'/public-under-test-'.Str::random(10);
        mkdir($this->public.'/uploads', 0777, true);
        $this->app->usePublicPath($this->public);
        config(['app.debug' => false, 'camis.upload.disk' => null]);
        $this->beforeApplicationDestroyed(fn () => Files::deleteDirectory($this->public));
    }

    private static function png(): string
    {
        return (string) base64_decode(self::PNG, true);
    }

    /** What is in public/uploads, dot-files included, by path. */
    private function stored(): array
    {
        $found = [];
        foreach (Files::allFiles($this->public.'/uploads', true) as $file) {
            $found[] = $file->getRelativePathname();
        }
        sort($found);

        return $found;
    }

    /** One tar member: a ustar header and its data, padded to the block. */
    private static function member(string $path, string $bytes): string
    {
        $header = str_pad($path, 100, "\0").str_pad('0000644', 8, "\0").str_pad('0000000', 8, "\0").str_pad('0000000', 8, "\0")
            .str_pad(decoct(strlen($bytes)), 11, '0', STR_PAD_LEFT)."\0".str_pad(decoct(0), 11, '0', STR_PAD_LEFT)."\0"
            .'        '.'0'.str_repeat("\0", 100).'ustar'."\0".'00'.str_repeat("\0", 247);
        $sum = array_sum(array_map('ord', str_split($header)));
        $header = substr_replace($header, str_pad(decoct($sum), 6, '0', STR_PAD_LEFT)."\0 ", 148, 8);

        return $header.str_pad($bytes, (int) ceil(strlen($bytes) / 512) * 512, "\0");
    }

    /** This app's own export of its files, with $assets added under assets/uploads/, as a tar. */
    private function archive(array $assets): string
    {
        Artisan::call('strapi:export', ['--file' => 'export-under-test-'.Str::random(8), '--no-encrypt' => true, '--no-compress' => true, '--only' => 'files']);
        preg_match('/Export archive is in (\S+)/', Artisan::output(), $match);
        $exported = $match[1] ?? '';
        $this->assertFileExists($exported);
        $untar = new ReflectionMethod(StrapiImport::class, 'untar');
        $entries = $untar->invoke(null, (string) file_get_contents($exported));
        unlink($exported);
        foreach ($assets as $name => $bytes) {
            $entries["assets/uploads/{$name}"] = $bytes;
        }
        $tar = '';
        foreach ($entries as $path => $bytes) {
            $tar .= self::member($path, $bytes);
        }
        $path = sys_get_temp_dir().'/import-under-test-'.Str::random(8).'.tar';
        file_put_contents($path, $tar.str_repeat("\0", 1024));
        $this->beforeApplicationDestroyed(static fn () => @unlink($path));

        return $path;
    }

    public function test_an_import_stores_only_the_files_no_server_could_send_as_other_than_they_are(): void
    {
        $archive = $this->archive([
            '.htaccess' => "RewriteEngine On\nAddHandler cgi-script .png\n",
            'sub/.htaccess' => "Options +ExecCGI\n",
            '.user.ini' => "auto_prepend_file=photo.png\n",
            'web.config' => '<configuration/>',
            'x.html' => '<!doctype html><script>alert(document.domain)</script>',
            'x.svg' => '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
            'x.php.png' => self::png(),
            'png.html' => self::png(),
            'page.png' => '<!doctype html><script>alert(1)</script>',
            'photo.png' => self::png(),
        ]);

        $import = $this->artisan('strapi:import', ['--file' => $archive, '--force' => true, '--only' => 'files']);
        // camis' import refuses each before it reaches the disk, and names it; the disk would too.
        foreach (['.htaccess', 'sub/.htaccess', '.user.ini', 'web.config', 'x.html', 'x.svg', 'x.php.png', 'png.html', 'page.png'] as $name) {
            $import->expectsOutputToContain("Not imported: asset {$name} (");
        }
        $import->assertSuccessful();
        $import->run();

        $this->assertSame(['photo.png'], $this->stored());
    }

    /** @return array<string, array{string, string}> */
    public static function refused(): array
    {
        $png = self::png();

        return [
            'a host configuration' => ['.htaccess', 'RewriteEngine On'],
            'one in a folder' => ['sub/.htaccess', 'RewriteEngine On'],
            "PHP's per-folder settings" => ['.user.ini', 'auto_prepend_file=x'],
            "IIS's configuration" => ['web.config', '<configuration/>'],
            'a page' => ['x.html', '<!doctype html>'],
            'a page, in capitals' => ['X.HTML', '<!doctype html>'],
            'an SVG' => ['x.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
            'a script before an image extension' => ['x.php.png', $png],
            'a script folder' => ['x.php/photo.png', $png],
            'a hidden folder' => ['.git/photo.png', $png],
            'PNG bytes named as a page' => ['png.html', $png],
            'PNG bytes without an extension' => ['png', $png],
            'PNG bytes named as a JPEG' => ['png.jpg', $png],
            'a page named as a PNG' => ['page.png', '<!doctype html>'],
        ];
    }

    #[DataProvider('refused')]
    public function test_the_upload_disk_refuses_it_by_any_write(string $path, string $bytes): void
    {
        Log::spy();
        $disk = StrapiUpload::disk();
        $disk->put('source.png', self::png());

        $disk->put($path, $bytes);
        $stream = fopen('php://memory', 'r+');
        self::assertIsResource($stream);
        fwrite($stream, $bytes);
        rewind($stream);
        $disk->writeStream($path, $stream);
        if ($bytes === self::png()) {
            $disk->copy('source.png', $path);
            $disk->move('source.png', $path);
        }

        $this->assertNotContains($path, $this->stored());
        $this->assertSame([], array_values(array_diff($this->stored(), ['source.png'])));
        Log::shouldHaveReceived('warning')->atLeast()->once();
    }

    public function test_the_upload_disk_makes_no_folder_named_as_a_script_or_hidden(): void
    {
        Log::spy();
        $disk = StrapiUpload::disk();

        $disk->makeDirectory('x.php');
        $disk->makeDirectory('.git');
        $disk->makeDirectory('2026');

        $this->assertSame(['2026'], $disk->directories());
    }

    /** A real JPEG, written to a file of its own; a large one is noise, which does not compress. */
    private function jpeg(int $side = 4): string
    {
        $image = imagecreatetruecolor($side, $side);
        mt_srand(7);
        for ($x = 0; $x < $side && $side > 4; $x++) {
            for ($y = 0; $y < $side; $y++) {
                imagesetpixel($image, $x, $y, mt_rand(0, 0xFFFFFF));
            }
        }
        ob_start();
        imagejpeg($image);
        $path = sys_get_temp_dir().'/jpeg-under-test-'.Str::random(8).'.jpg';
        file_put_contents($path, (string) ob_get_clean());
        $this->beforeApplicationDestroyed(static fn () => @unlink($path));

        return $path;
    }

    public function test_a_streamed_image_is_stored_whole(): void
    {
        $source = $this->jpeg();

        StrapiUpload::disk()->putFileAs('', new LocalFile($source), 'photo.jpg');

        $this->assertSame(file_get_contents($source), file_get_contents($this->public.'/uploads/photo.jpg'));
    }

    public function test_an_image_streamed_from_a_pipe_is_stored_whole(): void
    {
        $source = $this->jpeg();
        $pipe = popen('cat '.escapeshellarg($source), 'r');
        self::assertIsResource($pipe);
        $this->assertFalse(stream_get_meta_data($pipe)['seekable']);

        StrapiUpload::disk()->writeStream('photo.jpg', $pipe);
        pclose($pipe);

        $this->assertSame(file_get_contents($source), file_get_contents($this->public.'/uploads/photo.jpg'));
    }

    // Well past the 64 KiB read to check its type, and past a stream copy's 8 KiB chunks.
    public function test_a_large_image_streamed_from_a_pipe_is_stored_whole(): void
    {
        $source = $this->jpeg(600);
        $this->assertGreaterThan(2 * 65536, filesize($source));
        $pipe = popen('cat '.escapeshellarg($source), 'r');
        self::assertIsResource($pipe);

        StrapiUpload::disk()->writeStream('large.jpg', $pipe);
        pclose($pipe);

        $this->assertSame(file_get_contents($source), file_get_contents($this->public.'/uploads/large.jpg'));
    }

    public function test_a_disk_rooted_at_a_link_into_a_served_folder_is_guarded(): void
    {
        Log::spy();
        $link = sys_get_temp_dir().'/uploads-link-under-test-'.Str::random(8);
        symlink($this->public.'/uploads', $link);
        $this->beforeApplicationDestroyed(static fn () => @unlink($link));
        $disk = Storage::build(['driver' => 'local', 'root' => $link, 'throw' => true]);

        $disk->put('.htaccess', 'RewriteEngine On');
        $disk->put('photo.png', self::png());

        $this->assertSame(['photo.png'], $this->stored());
    }

    /** As when a provider registered before the app's has already used a disk. */
    public function test_a_disk_manager_made_before_the_guard_registers_is_guarded_too(): void
    {
        Log::spy();
        $this->app->instance('filesystem', new FilesystemManager($this->app));
        Storage::clearResolvedInstances();

        GuardedPublicDisk::register($this->app);
        StrapiUpload::disk()->put('.htaccess', 'RewriteEngine On');

        $this->assertSame([], $this->stored());
    }

    public function test_the_upload_disk_stores_what_an_upload_may_be(): void
    {
        $disk = StrapiUpload::disk();
        $disk->put('photo.png', self::png());
        $disk->put('thumbnail_photo.png', self::png());
        $disk->copy('photo.png', 'photo-copy.png');
        $disk->put('export.tar.gz.enc', random_bytes(64));
        $disk->put('data.csv', "a,b\n");

        $this->assertSame(['data.csv', 'export.tar.gz.enc', 'photo-copy.png', 'photo.png', 'thumbnail_photo.png'], $this->stored());
    }

    public function test_the_published_storage_disk_refuses_it_too(): void
    {
        Log::spy();
        $disk = Storage::build(['driver' => 'local', 'root' => storage_path('app/public').'/under-test-'.Str::random(6), 'throw' => true]);

        $disk->put('.htaccess', 'RewriteEngine On');
        $disk->put('x.html', '<!doctype html>');
        $disk->put('photo.png', self::png());

        $this->assertSame(['photo.png'], $disk->allFiles());
        Files::deleteDirectory($disk->path(''));
    }

    public function test_a_disk_the_web_server_does_not_serve_is_left_alone(): void
    {
        $disk = Storage::build(['driver' => 'local', 'root' => storage_path('app/private/under-test-'.Str::random(6)), 'throw' => true]);

        $disk->put('notes.html', '<!doctype html>');

        $this->assertSame(['notes.html'], $disk->allFiles());
        Files::deleteDirectory($disk->path(''));
    }

    /** A row whose file was refused points at nothing: the admin and the API still answer. */
    public function test_a_file_row_whose_file_was_refused_leaves_the_admin_and_the_api_working(): void
    {
        (new File())->forceFill(['name' => 'x.html', 'hash' => 'x', 'ext' => '.html', 'mime' => 'text/html', 'size' => 1.0, 'url' => '/uploads/x.html', 'provider' => 'local'])->save();
        $admin = AdminUser::query()->create(['firstname' => 'A', 'lastname' => 'B', 'email' => 'admin@example.com', 'password' => Hash::make('password'), 'is_active' => true]);
        $admin->assignRole('super-admin');

        $this->assertLessThan(500, $this->getJson('/api/upload/files')->status());
        $this->actingAs($admin, 'admin')->get('/admin/files')->assertOk();
    }
}
