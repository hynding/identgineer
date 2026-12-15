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
 * Refuses a request carrying a file whose name's extension is not one of the type its content
 * shows (PNG bytes named s.html, s.inc or s), with Strapi's 400 ValidationError. camis stores an
 * upload under that extension, which decides how a web server sends it: misnamed, an upload the type
 * checks let through as an image could be sent as a page on the CMS's origin. Appended to Laravel's
 * global middleware by the protected AppServiceProvider, so it covers every way in: the content
 * API's /api/upload and the admin panel's uploads alike. A file that failed to upload is left to
 * the app, which reports it.
 */
final class RefuseMisnamedUploads
{
    public function handle(Request $request, Closure $next): Response
    {
        foreach (Arr::flatten($request->allFiles()) as $file) {
            if ($file instanceof UploadedFile && $file->isValid() && ! self::namedAsItIs($file)) {
                return self::refusal($file);
            }
        }

        return $next($request);
    }

    /** Whether the file's extension is one the type of its content goes by. */
    public static function namedAsItIs(UploadedFile $file): bool
    {
        $extension = strtolower($file->getClientOriginalExtension());
        $type = $file->getMimeType();

        return $type !== null && in_array($extension, MimeTypes::getDefault()->getExtensions($type), true);
    }

    private static function refusal(UploadedFile $file): Response
    {
        $extension = strtolower($file->getClientOriginalExtension());
        $message = $extension === ''
            ? 'A file without an extension is not allowed'
            : "File extension '.{$extension}' does not match the file's content";

        return response()->json(
            ['data' => null, 'error' => ['status' => 400, 'name' => 'ValidationError', 'message' => $message, 'details' => (object) []]],
            400,
        );
    }
}
