<?php

declare(strict_types=1);

namespace Tests\Feature\Security;

use App\Models\File;
use App\Models\User;
use App\Security\RefuseMisnamedUploads;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Livewire\Features\SupportFileUploads\GenerateSignedUploadUrl;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\HttpFoundation\Response as SymfonyResponse;
use Tests\TestCase;

/**
 * An upload is stored under its own name's extension, which decides how a web server serves it: one
 * whose content is not of a type that extension names (PNG bytes named s.html, which a server would
 * send as a page on the CMS's origin) is refused before anything reads it
 * (App\Security\RefuseMisnamedUploads), whoever sends it and whatever type it is declared as.
 */
final class UploadNamesTest extends TestCase
{
    use RefreshDatabase;

    /** A one-pixel PNG. */
    private const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    private const DISK = 'uploads-under-test';

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        Storage::fake(self::DISK);
        config([
            'app.debug' => false,
            'camis.upload.disk' => self::DISK,
            'camis.upload.allowed_types' => ['image/png', 'image/jpeg', 'image/webp'],
        ]);
    }

    /** A signed-in account's bearer token, as anyone may register one. */
    private function signIn(): string
    {
        $user = User::factory()->create(['username' => 'uploader', 'email' => 'uploader@example.com', 'provider' => 'local', 'confirmed' => true, 'blocked' => false]);
        $user->assignRole('authenticated');
        $response = $this->postJson('/api/auth/local', ['identifier' => 'uploader@example.com', 'password' => 'password']);
        $response->assertOk();

        return (string) $response->json('jwt');
    }

    /** A file as the browser sends it: its bytes, the name it gives and the type it declares. */
    private function upload(string $bytes, string $name, string $declared): UploadedFile
    {
        $path = tempnam(sys_get_temp_dir(), 'upload-');
        self::assertIsString($path);
        file_put_contents($path, $bytes);

        return new UploadedFile($path, $name, $declared, null, true);
    }

    /** @return array<string, array{string}> */
    public static function misnamed(): array
    {
        return [
            'a page' => ['s.html'],
            'a page, in capitals' => ['S.HTML'],
            'a short page' => ['s.htm'],
            'an XHTML page' => ['s.xhtml'],
            'an include' => ['s.inc'],
            'an SVG' => ['s.svg'],
            'no extension' => ['s'],
            'an image of another kind' => ['s.jpg'],
            'a page after an image extension' => ['s.png.html'],
        ];
    }

    #[DataProvider('misnamed')]
    public function test_png_bytes_under_another_kind_of_name_are_refused_and_nothing_is_stored(string $name): void
    {
        $bytes = base64_decode(self::PNG, true).'<script>alert(document.domain)</script>';

        $response = $this->withToken($this->signIn())->post('/api/upload', ['files' => $this->upload($bytes, $name, 'image/png')], ['Accept' => 'application/json']);

        $response->assertStatus(400);
        $response->assertJsonPath('data', null);
        $response->assertJsonPath('error.status', 400);
        $response->assertJsonPath('error.name', 'ValidationError');
        self::assertSame(0, File::query()->count());
        self::assertSame([], Storage::disk(self::DISK)->allFiles());
    }

    public function test_one_misnamed_file_among_several_refuses_them_all(): void
    {
        $png = (string) base64_decode(self::PNG, true);

        $response = $this->withToken($this->signIn())->post('/api/upload', ['files' => [
            $this->upload($png, 'photo.png', 'image/png'),
            $this->upload($png, 's.html', 'image/png'),
        ]], ['Accept' => 'application/json']);

        $response->assertStatus(400);
        self::assertSame(0, File::query()->count());
    }

    /** @return array<string, array{string}> */
    public static function named(): array
    {
        return [
            'a PNG' => ['photo.png'],
            'a PNG, in capitals' => ['PHOTO.PNG'],
        ];
    }

    #[DataProvider('named')]
    public function test_an_image_named_as_its_kind_is_stored_under_that_extension(string $name): void
    {
        $response = $this->withToken($this->signIn())->post('/api/upload', ['files' => $this->upload((string) base64_decode(self::PNG, true), $name, 'image/png')], ['Accept' => 'application/json']);

        $response->assertStatus(201);
        self::assertSame('.png', $response->json('0.ext'));
        self::assertStringEndsWith('.png', (string) $response->json('0.url'));
    }

    /** What the middleware answers for a request carrying $files under the field `files`. */
    private function screened(array $files): SymfonyResponse
    {
        $request = Request::create('/any', 'POST', [], [], ['files' => $files]);

        return (new RefuseMisnamedUploads())->handle($request, static fn (): Response => new Response('passed on'));
    }

    /** A tar archive's first block: a member's name, and the ustar mark where tar keeps it. */
    /**
     * 512 bytes as an encrypted export reads: no signature of any type. Fixed, as random bytes
     * sometimes begin with one; the first test below holds them to that.
     */
    private static function ciphertext(): string
    {
        $bytes = '';
        for ($block = 0; $block < 8; $block++) {
            $bytes .= hash('sha512', 'encrypted export '.$block, true);
        }

        return $bytes;
    }

    public function test_the_stand_in_for_encrypted_bytes_has_no_type_of_its_own(): void
    {
        $this->assertSame(512, strlen(self::ciphertext()));
        $this->assertSame('application/octet-stream', (new \finfo(FILEINFO_MIME_TYPE))->buffer(self::ciphertext()));
    }

    private static function tar(): string
    {
        $block = str_pad('export.json', 257, "\0").'ustar'."\0".'00';

        return str_pad($block, 1024, "\0");
    }

    /**
     * Files no browser or host runs, and no image: the admin's Data Transfer export (encrypted by
     * default) and import, text a private upload may be. Their content's type does not name their
     * extension (an encrypted file is just bytes), and the app's own type rules decide on them.
     *
     * @return array<string, array{string, string}>
     */
    public static function private(): array
    {
        return [
            'an encrypted export' => ['export.tar.gz.enc', 'random'],
            'a compressed export' => ['export.tar.gz', 'gzip'],
            'an archive' => ['export.tar', 'tar'],
            'a table' => ['data.csv', "name,count\nshop,2\n"],
            'notes' => ['notes.md', "# Notes\n\nNothing here.\n"],
        ];
    }

    #[DataProvider('private')]
    public function test_a_file_no_browser_or_host_runs_and_no_image_passes_on(string $name, string $kind): void
    {
        $bytes = match ($kind) {
            'random' => self::ciphertext(),
            'gzip' => (string) gzencode(self::tar()),
            'tar' => self::tar(),
            default => $kind,
        };

        $answer = $this->screened([$this->upload($bytes, $name, 'application/octet-stream')]);

        $this->assertSame(200, $answer->getStatusCode(), (string) $answer->getContent());
        $this->assertSame('passed on', $answer->getContent());
    }

    /**
     * Named as a script or page a host may run, or a type a browser runs script in, whatever the
     * content; an image under another name; or named as an image without being one.
     *
     * @return array<string, array{string, string}>
     */
    public static function refused(): array
    {
        $png = (string) base64_decode(self::PNG, true);

        return [
            'PNG bytes named as a page' => ['s.html', $png],
            'text named as a page' => ['s.html', '<!doctype html><script>alert(1)</script>'],
            'text named as an include' => ['s.inc', '<?php echo 1;'],
            'text named as a script' => ['s.php', '<?php echo 1;'],
            'text named as a script, in capitals' => ['S.PHP', '<?php echo 1;'],
            'a script before an image extension' => ['shell.php.png', $png],
            'text named as an SVG' => ['s.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
            'text named as XML' => ['s.xml', '<?xml version="1.0"?><x/>'],
            'text named as JavaScript' => ['s.js', 'alert(1)'],
            'a host configuration' => ['.htaccess', 'SetHandler cgi-script'],
            "PHP's per-folder settings" => ['.user.ini', 'auto_prepend_file=x.png'],
            "IIS's configuration" => ['web.config', '<configuration/>'],
            'a numbered PHP before an image extension' => ['x.php5.png', $png],
            'PHP source before an image extension' => ['x.phps.png', $png],
            'a PHP-run GIF' => ['x.pgif', '<?php echo 1;'],
            'Flash' => ['x.swf', 'FWS'],
            'an XHTML page' => ['x.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"/>'],
            'PNG bytes without an extension' => ['s', $png],
            'PNG bytes after a trailing dot' => ['s.png.', $png],
            // A Windows host drops a name's trailing dots and spaces, so these are a script and its settings there.
            'a script with a trailing space' => ['x.php ', '<?php echo 1;'],
            'a script with a trailing dot' => ['x.php.', '<?php echo 1;'],
            "IIS's configuration with a trailing dot" => ['web.config.', '<configuration/>'],
            "Apache's type map" => ['x.var', "URI: x.html\nContent-type: text/html\n"],
            'a file Apache sends as is, its headers its own' => ['x.asis', "Status: 302\nLocation: https://elsewhere.example/\n\n"],
            'ColdFusion' => ['x.cfm', '<cfoutput>1</cfoutput>'],
            'a ColdFusion page' => ['x.cfml', '<cfoutput>1</cfoutput>'],
            'a ColdFusion component' => ['x.cfc', '<cfcomponent></cfcomponent>'],
            'a ColdFusion component before an image extension' => ['x.cfc.png', $png],
            'PNG bytes named as a JPEG' => ['s.jpg', $png],
            'PNG bytes named as an archive' => ['s.tar.gz.enc', $png],
            'a page named as a PNG' => ['s.png', '<!doctype html><script>alert(1)</script>'],
            'bytes named as a WebP' => ['s.webp', 'not an image'],
        ];
    }

    #[DataProvider('refused')]
    public function test_a_file_named_to_be_run_or_as_another_image_is_refused(string $name, string $bytes): void
    {
        $answer = $this->screened([$this->upload($bytes, $name, 'image/png')]);

        $this->assertSame(400, $answer->getStatusCode());
        $this->assertSame('ValidationError', json_decode((string) $answer->getContent(), true)['error']['name'] ?? null);
    }

    public function test_a_file_that_failed_to_upload_is_left_to_the_app_whatever_its_name(): void
    {
        $path = tempnam(sys_get_temp_dir(), 'upload-');
        self::assertIsString($path);
        file_put_contents($path, '<!doctype html>');
        $failed = new UploadedFile($path, 's.html', 'text/html', UPLOAD_ERR_PARTIAL, true);

        $answer = $this->screened([$failed]);

        $this->assertSame('passed on', $answer->getContent());
    }

    public function test_a_misnamed_file_deep_in_the_fields_is_refused(): void
    {
        $png = (string) base64_decode(self::PNG, true);
        $request = Request::create('/any', 'POST', [], [], ['data' => ['gallery' => [['image' => $this->upload($png, 's.html', 'image/png')]]]]);

        $answer = (new RefuseMisnamedUploads())->handle($request, static fn (): Response => new Response('passed on'));

        $this->assertSame(400, $answer->getStatusCode());
    }

    /**
     * The admin's uploads (its media picker, its Data Transfer import) go first to Livewire's
     * upload endpoint, under a URL the page is handed signed: an encrypted export is taken there,
     * a page named as one is not.
     */
    public function test_the_admin_upload_endpoint_takes_an_encrypted_export_and_refuses_a_page(): void
    {
        // The disk Livewire keeps uploads on while the app runs its tests.
        Storage::fake('tmp-for-tests');
        $url = app(GenerateSignedUploadUrl::class)->forLocal();

        $export = $this->post($url, ['files' => [$this->upload(self::ciphertext(), 'export.tar.gz.enc', 'application/octet-stream')]]);
        $page = $this->post($url, ['files' => [$this->upload((string) base64_decode(self::PNG, true), 's.html', 'image/png')]], ['Accept' => 'application/json']);

        $export->assertOk();
        $this->assertCount(1, (array) $export->json('paths'));
        $page->assertStatus(400);
    }
}
