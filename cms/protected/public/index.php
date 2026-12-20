<?php

use Illuminate\Foundation\Application;
use Illuminate\Http\Request;

define('LARAVEL_START', microtime(true));

// Laravel's front controller, which camis does not write, but before anything can fail: PHP shows
// no error of its own (Laravel turns display_errors off as it boots; before that an error would
// print the app's paths), and the answer already carries the headers every answer does and no
// X-Powered-By. An answer sent before Laravel's own (a failure before the app exists, the
// prerendered maintenance page) goes with them; Laravel's replaces them (App\Security\SecurityHeaders).
ini_set('display_errors', '0');
require __DIR__.'/../app/Security/SecurityHeaders.php';
App\Security\SecurityHeaders::sendBeforeTheApp();

// Determine if the application is in maintenance mode...
if (file_exists($maintenance = __DIR__.'/../storage/framework/maintenance.php')) {
    require $maintenance;
}

// Register the Composer autoloader...
require __DIR__.'/../vendor/autoload.php';

// Bootstrap Laravel and handle the request...
/** @var Application $app */
$app = require_once __DIR__.'/../bootstrap/app.php';
App\Security\SecurityHeaders::listen($app['events']);

$app->handleRequest(Request::capture());
