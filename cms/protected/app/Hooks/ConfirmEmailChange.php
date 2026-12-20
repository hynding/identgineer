<?php

declare(strict_types=1);

namespace App\Hooks;

use App\Accounts\EmailChanges;
use App\Hooks\Contracts\ConfirmEmailChangeEndpoint;
use Illuminate\Http\Request;

/** Ring 2 endpoint — hand-written, from the seed camis wrote. See App\Accounts\EmailChanges. */
final class ConfirmEmailChange implements ConfirmEmailChangeEndpoint
{
    public function handle(Request $request): mixed
    {
        return EmailChanges::confirm($request);
    }
}
