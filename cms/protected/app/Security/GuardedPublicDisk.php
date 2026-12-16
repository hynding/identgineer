<?php

declare(strict_types=1);

namespace App\Security;

use Illuminate\Contracts\Foundation\Application;
use Illuminate\Filesystem\FilesystemManager;
use Illuminate\Filesystem\LocalFilesystemAdapter;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Log;
use League\Flysystem\Config;
use League\Flysystem\FileAttributes;
use League\Flysystem\Filesystem;
use League\Flysystem\FilesystemAdapter;

/**
 * A local disk whose folder the web server serves (anything under public/, camis' upload disk
 * public/uploads by default, and storage/app/public, which storage:link publishes) stores nothing a
 * server could send as other than it is (UploadNames): not a host's settings (.htaccess), a page, a
 * script, nor an image under another name. Every write goes through it, whoever calls it, so an
 * import's files (strapi:import, the admin's Data Transfer, a push transfer), which come with no
 * upload request for RefuseMisnamedUploads to refuse, are held to the same rule. A refused file is
 * skipped, not stored, and logged as a warning, so the rest of an import goes on; its row, if any,
 * points at nothing, as a file deleted by hand would.
 */
final class GuardedPublicDisk implements FilesystemAdapter
{
    private function __construct(private readonly FilesystemAdapter $inner, private readonly string $root)
    {
    }

    /** Makes every local disk built from now on guarded when the web server serves its folder. */
    public static function register(Application $app): void
    {
        $extend = static function (FilesystemManager $manager) use ($app): void {
            $manager->extend('local', static function (Application $unused, array $config) use ($app): LocalFilesystemAdapter {
                $plain = $app->make('filesystem')->createLocalDriver($config);
                $root = (string) ($config['root'] ?? '');
                if (! self::served($root)) {
                    return $plain;
                }
                $adapter = $plain->getAdapter();
                $flysystem = new Filesystem(new self($adapter, $root), Arr::only($config, ['directory_visibility', 'disable_asserts', 'retain_visibility', 'temporary_url', 'url', 'visibility']));

                return new LocalFilesystemAdapter($flysystem, $adapter, $config);
            });
        };
        if ($app->resolved('filesystem')) {
            $extend($app->make('filesystem'));
        }
        $app->afterResolving('filesystem', $extend);
    }

    /** Whether the web server serves $root: it is public/ or below, or storage/app/public or below. */
    private static function served(string $root): bool
    {
        $real = static fn (string $path): string => rtrim(str_replace('\\', '/', realpath($path) ?: $path), '/');
        $folder = $real($root);
        foreach ([public_path(), storage_path('app/public')] as $served) {
            $served = $real($served);
            if ($folder === $served || str_starts_with($folder, $served.'/')) {
                return true;
            }
        }

        return false;
    }

    /** Why $path may not hold content of $type; null when it may. */
    private function refusal(string $path, ?string $type): ?string
    {
        return UploadNames::pathRefusal($path)
            ?? ($type === null ? null : UploadNames::contentRefusal(UploadNames::extension($path), $type));
    }

    /** Whether to skip the write: when refused, it is logged. */
    private function refused(string $path, ?string $type): bool
    {
        $reason = $this->refusal($path, $type);
        if ($reason !== null) {
            Log::warning("Not stored in {$this->root}: {$path} ({$reason})");
        }

        return $reason !== null;
    }

    private static function typeOf(string $contents): string
    {
        return (string) (new \finfo(FILEINFO_MIME_TYPE))->buffer($contents);
    }

    public function write(string $path, string $contents, Config $config): void
    {
        if (! $this->refused($path, self::typeOf($contents))) {
            $this->inner->write($path, $contents, $config);
        }
    }

    public function writeStream(string $path, $contents, Config $config): void
    {
        if ($this->refused($path, null)) {
            return;
        }
        // Read into a stream of its own, so the content can be checked and still written whole.
        $copy = fopen('php://temp', 'w+b');
        if ($copy === false) {
            throw new \RuntimeException('Cannot buffer a file to check it');
        }
        stream_copy_to_stream($contents, $copy);
        rewind($copy);
        $head = (string) fread($copy, 65536);
        rewind($copy);
        if (! $this->refused($path, self::typeOf($head))) {
            $this->inner->writeStream($path, $copy, $config);
        }
        fclose($copy);
    }

    public function copy(string $source, string $destination, Config $config): void
    {
        if (! $this->refused($destination, $this->inner->mimeType($source)->mimeType())) {
            $this->inner->copy($source, $destination, $config);
        }
    }

    public function move(string $source, string $destination, Config $config): void
    {
        if (! $this->refused($destination, $this->inner->mimeType($source)->mimeType())) {
            $this->inner->move($source, $destination, $config);
        }
    }

    public function createDirectory(string $path, Config $config): void
    {
        if (! $this->refused($path, null)) {
            $this->inner->createDirectory($path, $config);
        }
    }

    public function fileExists(string $path): bool
    {
        return $this->inner->fileExists($path);
    }

    public function directoryExists(string $path): bool
    {
        return $this->inner->directoryExists($path);
    }

    public function read(string $path): string
    {
        return $this->inner->read($path);
    }

    public function readStream(string $path)
    {
        return $this->inner->readStream($path);
    }

    public function delete(string $path): void
    {
        $this->inner->delete($path);
    }

    public function deleteDirectory(string $path): void
    {
        $this->inner->deleteDirectory($path);
    }

    public function setVisibility(string $path, string $visibility): void
    {
        $this->inner->setVisibility($path, $visibility);
    }

    public function visibility(string $path): FileAttributes
    {
        return $this->inner->visibility($path);
    }

    public function mimeType(string $path): FileAttributes
    {
        return $this->inner->mimeType($path);
    }

    public function lastModified(string $path): FileAttributes
    {
        return $this->inner->lastModified($path);
    }

    public function fileSize(string $path): FileAttributes
    {
        return $this->inner->fileSize($path);
    }

    public function listContents(string $path, bool $deep): iterable
    {
        return $this->inner->listContents($path, $deep);
    }
}
