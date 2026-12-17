<?php

declare(strict_types=1);

namespace App\Security;

use Symfony\Component\Mime\MimeTypes;

/**
 * What a file in a folder the web server serves may not be, by its path and by its content: a
 * server sends it by its name's extension, so it may not be named as something a host runs or a
 * browser runs script in, nor be a host's configuration, an image under another name, or named as an
 * image it is not. One rule for the upload requests (RefuseMisnamedUploads) and for every write to
 * such a folder (GuardedPublicDisk).
 */
final class UploadNames
{
    /**
     * Extensions a host hands to a handler (PHP, CGI, server-side includes, a page run as PHP; as
     * protected/public/.htaccess refuses them; Apache's type maps and as-is files, ColdFusion) or
     * that a browser runs script in.
     */
    private const RUN = '/^(?:php\d*|phtml|pht|phar|phps|pgif|inc|cgi|pl|py|sh|s?html?|xhtml|svgz?|xml|xsl|xslt|js|mjs|swf|var|asis|cfml?|cfc)$/';

    /** Files a host reads its settings from, whatever they begin with. */
    private const HOST_SETTINGS = ['web.config'];

    /**
     * Why no file may be stored at $path (a name, or a path of folders and a name); null when one may.
     * A name beginning with a dot (.htaccess, .user.ini) is a host's settings or hidden, and one
     * ending in a dot or a space is another name on a Windows host, which drops them (`x.php `,
     * `web.config.`); every part of every name after its first dot is checked, as a host's handler
     * runs `x.php.png`.
     */
    public static function pathRefusal(string $path): ?string
    {
        foreach (explode('/', strtolower($path)) as $name) {
            if (str_starts_with($name, '.') || rtrim($name, '. ') !== $name || in_array($name, self::HOST_SETTINGS, true)) {
                return "File name '{$name}' is not allowed";
            }
            foreach (array_slice(explode('.', $name), 1) as $extension) {
                if (preg_match(self::RUN, $extension) === 1) {
                    return "File extension '.{$extension}' is not allowed";
                }
            }
        }

        return null;
    }

    /**
     * Why a file named with $extension (lower case, without its dot) may not hold content of $type:
     * an image named as anything but its type, or a name of an image type it is not. Null otherwise:
     * any other file (an archive, an encrypted export, text) is left to the app's own type rules.
     */
    public static function contentRefusal(string $extension, string $type): ?string
    {
        $named = MimeTypes::getDefault()->getMimeTypes($extension);
        $isImage = static fn (string $candidate): bool => str_starts_with($candidate, 'image/');
        $imageMisnamed = $isImage($type) && ! in_array($extension, MimeTypes::getDefault()->getExtensions($type), true);
        $notTheImageNamed = array_filter($named, $isImage) !== [] && ! in_array($type, $named, true);
        if (! $imageMisnamed && ! $notTheImageNamed) {
            return null;
        }

        return $extension === '' ? 'A file without an extension is not allowed' : "File extension '.{$extension}' does not match the file's content";
    }

    /** The extension of the last name of $path, lower case and without its dot ('' for none). */
    public static function extension(string $path): string
    {
        return strtolower(pathinfo($path, PATHINFO_EXTENSION));
    }
}
