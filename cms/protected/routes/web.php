<?php

// The API host serves no page of its own: Laravel's welcome page is gone, so its root answers 404.
// The admin panel's routes are Filament's, and /.well-known/security.txt is registered by the
// protected AppServiceProvider.
