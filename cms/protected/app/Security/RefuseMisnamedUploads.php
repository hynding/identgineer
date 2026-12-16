<?php

declare(strict_types=1);

namespace App\Security;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Arr;
use Symfony\Component\HttpFoundation\Response;

/**
 * Refuses, with Strapi's 400 ValidationError, a request carrying a file a server could send as
 * other than it is (UploadNames): named as something a host or a browser runs, as a host's settings
 * (.htaccess), an image under another name, or named as an image it is not. Any other file (an
 * encrypted export, an archive, a table) goes to the app's own type rules untouched. Appended to
 * Laravel's global middleware by the protected AppServiceProvider, so it answers every upload
 * request (the content API's /api/upload, the admin's through Livewire's upload endpoint) with the
 * reason; what is written without one (an import's files) GuardedPublicDisk refuses. A file that
 * failed to upload is left to the app, which reports it.
 */
final class RefuseMisnamedUploads
{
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

    /** Why a server could send the file as other than it is; null when none could. */
    public static function refusal(UploadedFile $file): ?string
    {
        $name = $file->getClientOriginalName();

        return UploadNames::pathRefusal($name)
            ?? UploadNames::contentRefusal(UploadNames::extension($name), (string) $file->getMimeType());
    }
}
