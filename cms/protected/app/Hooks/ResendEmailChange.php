<?php

declare(strict_types=1);

namespace App\Hooks;

use App\Accounts\EmailChanges;
use App\Hooks\Contracts\ResendEmailChangeEndpoint;
use Illuminate\Http\Request;

/** Ring 2 endpoint — hand-written, from the seed camis wrote. See App\Accounts\EmailChanges. */
final class ResendEmailChange implements ResendEmailChangeEndpoint
{
    public function handle(Request $request): mixed
    {
        return EmailChanges::resend($request);
    }
}
