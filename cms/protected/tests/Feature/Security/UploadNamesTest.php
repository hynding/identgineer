<?php

declare(strict_types=1);

namespace Tests\Feature\Security;

use App\Models\File;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use PHPUnit\Framework\Attributes\DataProvider;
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
}
