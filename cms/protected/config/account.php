<?php

declare(strict_types=1);

/*
 * An account's change of address (app/Accounts/EmailChanges.php), from the environment
 * (cms/.env.example). Read here, not in the handlers, so `php artisan config:cache` keeps it.
 * Strapi never loads this file: its handlers read IDG_EMAIL_CHANGE_URL themselves.
 */
return [
    'email_change' => [
        // The site's page that confirms a change: the link sent to the new address is this with
        // ?code=… added. Without one no change is started (503), since none could be confirmed.
        'url' => env('IDG_EMAIL_CHANGE_URL'),
    ],
];
