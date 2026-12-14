<?php

declare(strict_types=1);

namespace App\Security;

/**
 * What a production deployment must not be served with: debug on, an application key, token secret
 * or mail credential missing or still a placeholder, or an admin session cookie that is not Secure,
 * HttpOnly and SameSite. Each problem begins with the variable to fix and never holds its value.
 * Framework-free (the configuration is read through $config), so cms/tests/deployment-check.test.ts
 * runs it with plain PHP; DeploymentGuard applies it to the app.
 */
final class DeploymentCheck
{
    /** Values that only stand in for a secret: the example files' and the usual defaults. */
    private const PLACEHOLDERS = ['secret', 'password', 'changeme', 'change-me', 'null', 'example'];

    /** The salts of API and transfer tokens: Strapi's own are 16 random bytes in base64. */
    private const SALT_LENGTH = 16;

    /** What signs an admin's access token. */
    private const SECRET_LENGTH = 32;

    /**
     * @param callable(string): mixed $config a configuration value by its key, as config() reads it
     *
     * @return list<string>
     */
    public static function problems(callable $config): array
    {
        if ($config('app.env') !== 'production') {
            return [];
        }

        return array_values(array_filter([
            $config('app.debug') === true ? 'APP_DEBUG is on in production, where an error would answer with its stack trace, queries and settings' : null,
            self::validKey($config('app.key'), (string) $config('app.cipher')) ? null : 'APP_KEY is missing, a placeholder or not a key for the cipher (php artisan key:generate)',
            self::secret($config('camis.api_tokens.salt'), self::SALT_LENGTH) ? null : 'API_TOKEN_SALT is missing, a placeholder or shorter than '.self::SALT_LENGTH.' characters',
            self::secret($config('camis.transfer_tokens.salt'), self::SALT_LENGTH) ? null : 'TRANSFER_TOKEN_SALT is missing, a placeholder or shorter than '.self::SALT_LENGTH.' characters',
            self::secret($config('camis.admin_auth.secret'), self::SECRET_LENGTH) ? null : 'ADMIN_JWT_SECRET is missing, a placeholder or shorter than '.self::SECRET_LENGTH.' characters',
            ...self::mailProblems($config),
            self::databaseProblem($config),
            $config('session.secure') === true ? null : 'SESSION_SECURE_COOKIE is not true: the admin session cookie would be sent over plain http',
            $config('session.http_only') === true ? null : 'SESSION_HTTP_ONLY is not true: scripts could read the admin session cookie',
            in_array($config('session.same_site'), ['strict', 'lax'], true) ? null : 'SESSION_SAME_SITE is not strict or lax: other sites could send the admin session cookie',
        ]));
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
     * The credentials of the mailer in use. A mailer that needs none (log, array, sendmail) is not
     * checked: what it does with mail is the deployment's choice.
     *
     * @param callable(string): mixed $config
     *
     * @return list<string|null>
     */
    private static function mailProblems(callable $config): array
    {
        return match ($config('mail.default')) {
            'smtp' => self::smtpProblems($config),
            'postmark' => [self::isPlaceholder($config('services.postmark.key')) ? 'POSTMARK_API_KEY is missing or a placeholder' : null],
            'resend' => [self::isPlaceholder($config('services.resend.key')) ? 'RESEND_API_KEY is missing or a placeholder' : null],
            'ses' => [
                self::isPlaceholder($config('services.ses.key')) ? 'AWS_ACCESS_KEY_ID is missing or a placeholder' : null,
                self::isPlaceholder($config('services.ses.secret')) ? 'AWS_SECRET_ACCESS_KEY is missing or a placeholder' : null,
            ],
            default => [],
        };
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

        return [
            self::isPlaceholder($config('mail.mailers.smtp.host')) ? 'MAIL_HOST is missing or a placeholder' : null,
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
}
