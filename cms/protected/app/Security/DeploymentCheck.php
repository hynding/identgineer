<?php

declare(strict_types=1);

namespace App\Security;

/**
 * What a production deployment must not be served with: debug on, an application key, token secret
 * or credential of a service the app uses (mail, Redis, Memcached, an S3 or Cloudinary disk) missing
 * or still a placeholder (but AWS's keys, which the host's role may supply instead), mail that
 * reaches no one, uploads of any type or of one a browser runs (served from the CMS's origin), or an
 * admin session cookie that is not Secure, HttpOnly and SameSite. Every environment but the development ones (DEVELOPMENT_ENVIRONMENTS, named
 * exactly) is checked as production, so a misspelt or missing APP_ENV fails closed. Each problem
 * begins with the variable to fix and never holds its value. Framework-free (the configuration is
 * read through $config), so cms/tests/deployment-check.test.ts runs it with plain PHP;
 * DeploymentGuard applies it to the app, and config/app.php asks isProduction before any provider.
 */
final class DeploymentCheck
{
    /** The environments that are not checked, and may run with debug on. */
    public const DEVELOPMENT_ENVIRONMENTS = ['local', 'development', 'testing'];

    /** Hosts that reach a relay on the same machine, which may take mail without credentials. */
    private const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '::1'];

    /** Mailers that keep mail in the app: account mail would reach no one. */
    private const UNDELIVERED = ['log', 'array'];

    /** Values that only stand in for a secret: the example files' and the usual defaults. */
    private const PLACEHOLDERS = ['secret', 'password', 'changeme', 'change-me', 'null', 'example'];

    /** The salts of API and transfer tokens: Strapi's own are 16 random bytes in base64. */
    private const SALT_LENGTH = 16;

    /** What signs an admin's access token. */
    private const SECRET_LENGTH = 32;

    /** The hosts a plain http link may name: this machine, where no one reads it on its way. */
    private const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

    /** Types a browser runs script in, which no upload may be: it is served from the CMS's origin. */
    private const ACTIVE_TYPES = ['text/html', 'application/xhtml+xml', 'image/svg+xml', 'application/xml', 'text/xml', 'text/javascript', 'application/javascript'];

    /**
     * @param callable(string): mixed $config a configuration value by its key, as config() reads it
     *
     * @return list<string>
     */
    public static function problems(callable $config): array
    {
        if (! self::isProduction($config('app.env'))) {
            return [];
        }

        return array_values(array_filter([
            $config('app.debug') === true || $config('app.requested_debug') === true ? 'APP_DEBUG is on in production, where an error would answer with its stack trace, queries and settings' : null,
            self::validKey($config('app.key'), (string) $config('app.cipher')) ? null : 'APP_KEY is missing, a placeholder or not a key for the cipher (php artisan key:generate)',
            self::secret($config('camis.api_tokens.salt'), self::SALT_LENGTH) ? null : 'API_TOKEN_SALT is missing, a placeholder or shorter than '.self::SALT_LENGTH.' characters',
            self::secret($config('camis.transfer_tokens.salt'), self::SALT_LENGTH) ? null : 'TRANSFER_TOKEN_SALT is missing, a placeholder or shorter than '.self::SALT_LENGTH.' characters',
            self::secret($config('camis.admin_auth.secret'), self::SECRET_LENGTH) ? null : 'ADMIN_JWT_SECRET is missing, a placeholder or shorter than '.self::SECRET_LENGTH.' characters',
            ...self::mailProblems($config, (string) $config('mail.default'), 'MAIL_MAILER is '.$config('mail.default')),
            self::databaseProblem($config),
            self::redisProblem($config),
            self::memcachedProblem($config),
            ...self::diskProblems($config),
            self::uploadTypesProblem($config('camis.upload.allowed_types')),
            self::emailChangeLinkProblem($config('camis-email-change.url'), $config('app.earlier_email_change_url')),
            $config('session.secure') === true ? null : 'SESSION_SECURE_COOKIE is not true: the admin session cookie would be sent over plain http',
            $config('session.http_only') === true ? null : 'SESSION_HTTP_ONLY is not true: scripts could read the admin session cookie',
            in_array(is_string($config('session.same_site')) ? strtolower($config('session.same_site')) : null, ['strict', 'lax'], true) ? null : 'SESSION_SAME_SITE is not strict or lax: other sites could send the admin session cookie',
        ]));
    }

    /**
     * The page a change of address links to, where one is set: unset, camis answers a request for
     * one 503. camis answers so for a page it would not link to either, but only once someone asks,
     * so each is told apart as App\Support\CamisEmailChanges does. The variable's earlier name alone
     * ($earlier) is a setting its owner takes for set.
     */
    private static function emailChangeLinkProblem(mixed $url, mixed $earlier): ?string
    {
        if ($url === null || $url === '') {
            return $earlier === null || $earlier === '' ? null : 'CAMIS_EMAIL_CHANGE_URL is not set, but IDG_EMAIL_CHANGE_URL is, its earlier name, which nothing reads now: give it the new one';
        }
        if (is_string($url)
            && preg_match('~\A(https?)://([a-z0-9.-]+|\[[0-9a-f:.]+\])(:\d{1,5})?(?:/[!-"$->@-\[\]-\~]*)?\z~i', $url, $parts) === 1
            && (strtolower($parts[1]) === 'https' || in_array(strtolower($parts[2]), self::LOOPBACK_HOSTS, true))) {
            return null;
        }

        return 'CAMIS_EMAIL_CHANGE_URL is not an https address in plain ASCII without a query, fragment or credentials: a change of address\'s link would carry its code over plain http, or nowhere';
    }

    /** Whether $environment is checked as production: any but the development ones, named exactly. */
    public static function isProduction(mixed $environment): bool
    {
        return ! in_array($environment, self::DEVELOPMENT_ENVIRONMENTS, true);
    }

    public static function isPlaceholder(mixed $value): bool
    {
        if (! is_string($value) || trim($value) === '') {
            return true;
        }
        $lower = strtolower(trim($value));

        return str_starts_with($lower, 'replace-') || in_array($lower, self::PLACEHOLDERS, true);
    }

    private static function secret(mixed $value, int $length): bool
    {
        return ! self::isPlaceholder($value) && strlen((string) $value) >= $length;
    }

    /** As Laravel's encrypter reads APP_KEY: base64: and the key's bytes, or the bytes as they are. */
    private static function validKey(mixed $key, string $cipher): bool
    {
        if (self::isPlaceholder($key)) {
            return false;
        }
        $bytes = (string) $key;
        if (str_starts_with($bytes, 'base64:')) {
            $decoded = base64_decode(substr($bytes, 7), true);
            if ($decoded === false) {
                return false;
            }
            $bytes = $decoded;
        }

        return strlen($bytes) === (str_contains(strtolower($cipher), '128') ? 16 : 32);
    }

    /**
     * The credentials of the mailer $name: a failover or round robin needs each of its mailers to
     * pass, and a mailer that keeps mail in the app (log, array) is refused. sendmail hands mail to
     * the machine's own MTA and needs none.
     *
     * @param callable(string): mixed $config
     * @param list<string> $seen the pools $name is a mailer of, which it may not name again
     *
     * @return list<string|null>
     */
    private static function mailProblems(callable $config, string $name, string $refusal, array $seen = []): array
    {
        $transport = $config("mail.mailers.{$name}.transport") ?? $name;
        if (in_array($transport, self::UNDELIVERED, true)) {
            return [$refusal.': account mail (a confirmation, a password reset) would reach no one'];
        }

        return match ($transport) {
            'failover', 'roundrobin' => self::poolProblems($config, $name, $refusal, [...$seen, $name]),
            'smtp' => self::smtpProblems($config),
            'postmark' => [self::isPlaceholder($config('services.postmark.key')) ? 'POSTMARK_API_KEY is missing or a placeholder' : null],
            'resend' => [self::isPlaceholder($config('services.resend.key')) ? 'RESEND_API_KEY is missing or a placeholder' : null],
            'ses' => self::awsProblems($config('services.ses.key'), $config('services.ses.secret')),
            default => [],
        };
    }

    /**
     * @param callable(string): mixed $config
     * @param list<string> $seen
     *
     * @return list<string|null>
     */
    private static function poolProblems(callable $config, string $name, string $refusal, array $seen): array
    {
        $members = $config("mail.mailers.{$name}.mailers");
        if (! is_array($members) || $members === []) {
            return [$refusal.' with no mailers'];
        }
        $problems = [];
        foreach ($members as $member) {
            if (is_string($member) && ! in_array($member, $seen, true)) {
                array_push($problems, ...self::mailProblems($config, $member, "{$refusal} with {$member} among its mailers", $seen));
            }
        }

        return array_values(array_unique(array_filter($problems)));
    }

    /**
     * @param callable(string): mixed $config
     *
     * @return list<string|null>
     */
    private static function smtpProblems(callable $config): array
    {
        $url = $config('mail.mailers.smtp.url');
        if (is_string($url) && $url !== '') {
            $parts = parse_url($url);
            $credentials = [$parts['user'] ?? null, isset($parts['pass']) ? rawurldecode($parts['pass']) : null];

            return [self::isPlaceholder($credentials[0]) || self::isPlaceholder($credentials[1]) ? 'MAIL_URL has no user and password, or a placeholder' : null];
        }

        $host = $config('mail.mailers.smtp.host');
        if (in_array($host, self::LOCAL_HOSTS, true) && self::isPlaceholder($config('mail.mailers.smtp.username')) && self::isPlaceholder($config('mail.mailers.smtp.password'))) {
            return [];
        }

        return [
            self::isPlaceholder($host) ? 'MAIL_HOST is missing or a placeholder' : null,
            self::isPlaceholder($config('mail.mailers.smtp.username')) ? 'MAIL_USERNAME is missing or a placeholder' : null,
            self::isPlaceholder($config('mail.mailers.smtp.password')) ? 'MAIL_PASSWORD is missing or a placeholder' : null,
        ];
    }

    /**
     * A database password may be empty (sqlite, or a server reached through its socket), but never
     * the example's placeholder.
     *
     * @param callable(string): mixed $config
     */
    private static function databaseProblem(callable $config): ?string
    {
        $connection = (string) $config('database.default');
        $password = $config("database.connections.{$connection}.password");
        if ($config("database.connections.{$connection}.driver") === 'sqlite' || $password === null || $password === '') {
            return null;
        }

        return self::isPlaceholder($password) ? 'DB_PASSWORD is a placeholder' : null;
    }

    /**
     * Redis may need no password (a server on the same machine), but never the example's
     * placeholder, when the cache, the sessions or the queue use it.
     *
     * @param callable(string): mixed $config
     */
    private static function redisProblem(callable $config): ?string
    {
        $used = $config('cache.default') === 'redis' || $config('session.driver') === 'redis' || $config('queue.default') === 'redis';
        $placeholder = static fn (mixed $password): bool => $password !== null && $password !== '' && self::isPlaceholder($password);

        return $used && ($placeholder($config('database.redis.default.password')) || $placeholder($config('database.redis.cache.password'))) ? 'REDIS_PASSWORD is a placeholder' : null;
    }

    /** @param callable(string): mixed $config */
    private static function memcachedProblem(callable $config): ?string
    {
        $sasl = $config('cache.stores.memcached.sasl');
        $password = is_array($sasl) ? ($sasl[1] ?? null) : null;

        return $config('cache.default') === 'memcached' && $password !== null && $password !== '' && self::isPlaceholder($password) ? 'MEMCACHED_PASSWORD is a placeholder' : null;
    }

    /**
     * The keys of the disks files are stored on: Laravel's default disk and camis' upload disk.
     *
     * @param callable(string): mixed $config
     *
     * @return list<string|null>
     */
    private static function diskProblems(callable $config): array
    {
        $disks = array_unique(array_filter([$config('filesystems.default'), $config('camis.upload.disk')], static fn (mixed $disk): bool => is_string($disk) && $disk !== ''));
        $problems = [];
        foreach ($disks as $disk) {
            $setting = static fn (string $key): mixed => $config("filesystems.disks.{$disk}.{$key}") ?? $config("camis.upload.disks.{$disk}.{$key}");
            $problems = [...$problems, ...match ($setting('driver')) {
                's3' => self::awsProblems($setting('key'), $setting('secret')),
                'cloudinary' => self::cloudinaryProblems($setting),
                default => [],
            }];
        }

        return $problems;
    }

    /**
     * AWS's keys, both or neither: with neither, the AWS SDK takes the host's credentials (an IAM
     * role, its environment), which the check cannot see and so trusts.
     *
     * @return list<string|null>
     */
    private static function awsProblems(mixed $key, mixed $secret): array
    {
        if (($key === null || $key === '') && ($secret === null || $secret === '')) {
            return [];
        }

        return [
            self::isPlaceholder($key) ? 'AWS_ACCESS_KEY_ID is missing or a placeholder' : null,
            self::isPlaceholder($secret) ? 'AWS_SECRET_ACCESS_KEY is missing or a placeholder' : null,
        ];
    }

    /** CAMIS_UPLOAD_ALLOWED_TYPES unset lets every type through; a pattern may match an active one. */
    private static function uploadTypesProblem(mixed $allowed): ?string
    {
        if (! is_array($allowed)) {
            return 'CAMIS_UPLOAD_ALLOWED_TYPES is unset: any type could be uploaded, a page or an SVG among them, and served from the CMS';
        }
        foreach ($allowed as $pattern) {
            $expression = '/^'.str_replace('\\*', '.*', preg_quote(strtolower((string) $pattern), '/')).'$/';
            foreach (self::ACTIVE_TYPES as $type) {
                if (preg_match($expression, $type) === 1) {
                    return "CAMIS_UPLOAD_ALLOWED_TYPES lets through {$type}, which a browser runs script in, served from the CMS";
                }
            }
        }

        return null;
    }

    /**
     * CLOUDINARY_URL (cloudinary://key:secret@cloud) or the key and secret on their own.
     *
     * @param callable(string): mixed $setting
     *
     * @return list<string|null>
     */
    private static function cloudinaryProblems(callable $setting): array
    {
        $url = $setting('url');
        if (is_string($url) && $url !== '') {
            $parts = parse_url($url);
            if (is_array($parts) && ! self::isPlaceholder($parts['user'] ?? null) && ! self::isPlaceholder($parts['pass'] ?? null)) {
                return [];
            }
        }

        return [
            self::isPlaceholder($setting('key')) ? 'CLOUDINARY_KEY is missing or a placeholder (or CLOUDINARY_URL)' : null,
            self::isPlaceholder($setting('secret')) ? 'CLOUDINARY_SECRET is missing or a placeholder (or CLOUDINARY_URL)' : null,
        ];
    }
}
