<?php

declare(strict_types=1);

namespace App\Security;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Arr;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Mime\MimeTypes;

/**
 * Refuses, with Strapi's 400 ValidationError, a request carrying a file a server could send as
 * something other than what it is: one with an extension anywhere in its name that a host runs or a
 * browser runs script in (RUN), an image under a name that is not its type's (PNG bytes named
 * s.html, s.jpg or s), or a file named as an image that is not that image. camis stores an upload
 * under its name's extension, which decides how any server sends it, Apache or not. Any other file
 * (an encrypted export, an archive, a table) goes to the app's own type rules untouched. Appended
 * to Laravel's global middleware by the protected AppServiceProvider, so it covers every way in:
 * the content API's /api/upload and the admin's uploads (Livewire's upload endpoint) alike. A file
 * that failed to upload is left to the app, which reports it.
 */
final class RefuseMisnamedUploads
{
    /**
     * Extensions a host hands to a handler (PHP, CGI, server-side includes, a page run as PHP; as
     * protected/public/.htaccess refuses them) or that a browser runs script in, or a host reads.
     */
    private const RUN = '/^(?:php\d*|phtml|pht|phar|phps|pgif|inc|cgi|pl|py|sh|s?html?|xhtml|svgz?|xml|xsl|xslt|js|mjs|swf|htaccess)$/';

    public function handle(Request $request, Closure $next): Response
    {
        foreach (Arr::flatten($request->allFiles()) as $file) {
            $reason = $file instanceof UploadedFile && $file->isValid() ? self::refusal($file) : null;
            if ($reason !== null) {
                return response()->json(
                    ['data' => null, 'error' => ['status' => 400, 'name' => 'ValidationError', 'message' => $reason, 'details' => (object) []]],
                    400,
                );
            }
        }

        return $next($request);
    }

    /** Why a server could send the file as other than it is, by its name; null when none could. */
    public static function refusal(UploadedFile $file): ?string
    {
        foreach (array_slice(explode('.', strtolower($file->getClientOriginalName())), 1) as $extension) {
            if (preg_match(self::RUN, $extension) === 1) {
                return "File extension '.{$extension}' is not allowed";
            }
        }
        $extension = strtolower($file->getClientOriginalExtension());
        $content = (string) $file->getMimeType();
        $named = MimeTypes::getDefault()->getMimeTypes($extension);
        $isImage = static fn (string $type): bool => str_starts_with($type, 'image/');
        $imageMisnamed = $isImage($content) && ! in_array($extension, MimeTypes::getDefault()->getExtensions($content), true);
        $notTheImageNamed = array_filter($named, $isImage) !== [] && ! in_array($content, $named, true);
        if (! $imageMisnamed && ! $notTheImageNamed) {
            return null;
        }

        return $extension === '' ? 'A file without an extension is not allowed' : "File extension '.{$extension}' does not match the file's content";
    }
}
