<?php

declare(strict_types=1);

namespace App\Accounts;

use App\Models\EmailChange;
use App\Models\User;
use App\Support\StrapiUsers;
use Carbon\CarbonImmutable;
use Illuminate\Database\QueryException;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;
use PDOException;
use Throwable;

/**
 * An account's change of address, behind RequestEmailChange, ResendEmailChange and
 * ConfirmEmailChange; protected/src/email-change/ is the same on Strapi, with the same answers.
 *
 * A change is asked for with the account's password and a new address. The new address is sent a
 * link holding a random code, and the old address is told; the change is kept as an EmailChange
 * holding the code's SHA-256 alone, the SHA-256 of the account's password hash as it was, and an
 * expiry LIFETIME_MINUTES away. Following the link (ConfirmEmailChange) changes the address, ends
 * every session and token of the account and tells the old address again. The code works once,
 * and not once a newer change is asked for (each request replaces the account's change), the
 * password has changed (its hash no longer matches), the account or the change is deleted, or the
 * change has expired. Every refusal of a code is the same answer.
 *
 * Whether another account holds the new address is in no answer: the change is kept and answered
 * alike, and that address is sent a notice in place of the link, so no code that could confirm it
 * ever exists outside this request. An account asks, or resends, at most PER_HOUR times an hour,
 * wrong passwords included.
 */
final class EmailChanges
{
    public const LIFETIME_MINUTES = 30;

    public const PER_HOUR = 5;

    /** RFC 5321's longest address, which the model's newEmail holds. */
    public const MAX_ADDRESS_CHARACTERS = 254;

    public const WRONG_PASSWORD = 'The provided current password is invalid';

    public const REFUSED_LINK = 'This link is not valid, or has expired';

    // 32 random bytes in base64url, without padding.
    private const CODE = '/\A[A-Za-z0-9_-]{43}\z/';

    public const MAX_LOCAL_PART_CHARACTERS = 64;

    /** The refusal of a value that is not a plain ASCII address, naming the form to write one in. */
    public const ASCII_ADDRESS = 'email must be a valid email in ASCII, an international domain in its xn-- form';

    // ASCII alone, as registration takes it: a mailer sends such an address as it is, where it
    // folds a look-alike (fullwidth or mathematical letters, a Kelvin sign) to another address under
    // UTS-46, so an address in use is compared exactly as it is mailed.
    private const PRINTABLE_ASCII = '/\A[\x21-\x7e]*\z/';

    // RFC 5322's atext: a dot-atom local part with no quotes, brackets, commas, controls or
    // whitespace, so no mailer reads it as anything else.
    private const LOCAL_PART = '/\A[a-z0-9!#$%&\'*+\/=?^_`{|}~\-]+(?:\.[a-z0-9!#$%&\'*+\/=?^_`{|}~\-]+)*\z/';

    // Letters and digits with inner hyphens, at most 63 characters (an xn-- label among them): no
    // address literal.
    private const LABEL = '/\A[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\z/';

    /** The hosts a plain http link may name: this machine. */
    private const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

    private const DIGITS = '/\A[0-9]+\z/';

    public static function request(Request $request): JsonResponse
    {
        $user = $request->user();
        if (! $user instanceof User) {
            return self::refusal(403, 'ForbiddenError', 'Forbidden');
        }
        $body = $request->json()->all();
        // Refused before anything is kept, counted or sent.
        $email = self::normalAddress($body['email'] ?? null);
        if ($email === null) {
            return self::fieldRefusal(self::ASCII_ADDRESS);
        }
        // Counted from here: every request that checks the password or sends mail.
        if (($limited = self::countAttempt($user)) !== null) {
            return $limited;
        }
        $password = $body['password'] ?? null;
        if (! is_string($password) || $password === '' || strlen($password) > 4096 || ! StrapiUsers::passwordMatches($user, $password)) {
            return self::refusal(400, 'ValidationError', self::WRONG_PASSWORD);
        }
        $current = (string) $user->email;
        if ($email === (self::normalAddress($current) ?? mb_strtolower($current))) {
            return self::fieldRefusal('email is the account\'s address already');
        }
        $link = self::linkBase();
        if ($link === null) {
            return self::unavailable('IDG_EMAIL_CHANGE_URL is not an https address (or http on this machine) without a query or fragment');
        }

        return self::issue($user, $email, $link, notifyOldAddress: true);
    }

    public static function resend(Request $request): JsonResponse
    {
        $user = $request->user();
        if (! $user instanceof User) {
            return self::refusal(403, 'ForbiddenError', 'Forbidden');
        }
        if (($limited = self::countAttempt($user)) !== null) {
            return $limited;
        }
        $link = self::linkBase();
        if ($link === null) {
            return self::unavailable('IDG_EMAIL_CHANGE_URL is not an https address (or http on this machine) without a query or fragment');
        }
        try {
            $change = EmailChange::query()->where('owner_id', $user->getKey())->latest('id')->first();
        } catch (QueryException|PDOException $error) {
            return self::unavailable('the database failed ('.class_basename($error).')');
        }
        if ($change === null || ! self::stillValid($change, $user)) {
            return self::refusal(404, 'NotFoundError', 'No change of address is waiting');
        }

        return self::issue($user, (string) $change->new_email, $link, notifyOldAddress: false);
    }

    public static function confirm(Request $request): JsonResponse
    {
        $code = $request->json('token');
        if (! is_string($code) || preg_match(self::CODE, $code) !== 1) {
            return self::refusal(400, 'ValidationError', self::REFUSED_LINK);
        }
        $hash = hash('sha256', $code);
        try {
            // Again when the database undoes it for a deadlock, as with a refresh of the account's.
            $done = DB::transaction(fn () => self::apply($hash), 3);
        } catch (UniqueConstraintViolationException) {
            // Another confirmation took the address (or the username it moves to) between this
            // one's check and its write; the transaction is undone, and the link is refused as one
            // to a taken address is.
            $done = null;
        } catch (QueryException|PDOException $error) {
            return self::unavailable('the database failed ('.class_basename($error).')');
        }
        if ($done === null) {
            return self::refusal(400, 'ValidationError', self::REFUSED_LINK);
        }
        [$oldAddress, $newAddress] = $done;
        self::sendQuietly($oldAddress, ...EmailChangeMail::changed($newAddress));

        return self::answer(['email' => $newAddress]);
    }

    /** @return array{0: string, 1: string}|null the old and new address, or null for a refused code */
    private static function apply(string $hash): ?array
    {
        $change = EmailChange::query()->where('token_hash', $hash)->lockForUpdate()->first();
        // The lookup is by the hash, which no caller chooses; this compares it as a secret anyway.
        if ($change === null || ! hash_equals((string) $change->token_hash, $hash)) {
            return null;
        }
        $user = User::query()->whereKey($change->owner_id)->lockForUpdate()->first();
        $newAddress = (string) $change->new_email;
        if ($user === null || ! self::stillValid($change, $user) || self::heldByAnother($newAddress, $user)) {
            EmailChange::query()->whereKey($change->getKey())->delete();

            return null;
        }
        // Single use: of two requests with one code, one deletes the change and the other finds none.
        if (EmailChange::query()->whereKey($change->getKey())->where('token_hash', $hash)->delete() !== 1) {
            return null;
        }
        $oldAddress = (string) $user->email;
        $changes = ['email' => $newAddress, 'confirmed' => true];
        // A username that is the old address would still sign in as it, and name an address the
        // account no longer holds.
        if (mb_strtolower((string) $user->username) === mb_strtolower($oldAddress)) {
            $changes['username'] = $newAddress;
        }
        // The new address ends every session and token of the account (CredentialChanges).
        $user->forceFill($changes)->save();

        return [$oldAddress, $newAddress];
    }

    private static function issue(User $user, string $email, string $link, bool $notifyOldAddress): JsonResponse
    {
        $code = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
        $expires = CarbonImmutable::now()->addMinutes(self::LIFETIME_MINUTES);
        try {
            $taken = self::heldByAnother($email, $user);
            $change = DB::transaction(function () use ($user, $email, $code, $expires): EmailChange {
                // One change at a time: a newer one replaces the account's older one and its code.
                EmailChange::query()->where('owner_id', $user->getKey())->delete();
                $change = new EmailChange;
                $change->forceFill([
                    'owner_id' => $user->getKey(),
                    'new_email' => $email,
                    'token_hash' => hash('sha256', $code),
                    'password_stamp' => self::passwordStamp($user),
                    'expires_at' => $expires,
                ])->save();

                return $change;
            });
        } catch (QueryException|PDOException $error) {
            return self::unavailable('the database failed ('.class_basename($error).')');
        }
        try {
            // The code leaves this request only in the link, and only to an address no one holds.
            $taken
                ? self::send($email, ...EmailChangeMail::taken())
                : self::send($email, ...EmailChangeMail::link($link.'?code='.$code, self::LIFETIME_MINUTES));
            if ($notifyOldAddress) {
                self::send((string) $user->email, ...EmailChangeMail::asked($email, self::LIFETIME_MINUTES));
            }
        } catch (Throwable $error) {
            // Any failure to make or send a mail, not only the transport's: the same 503, with
            // nothing kept, and the exception's class alone logged, as its message may hold the address.
            EmailChange::query()->whereKey($change->getKey())->delete();

            return self::unavailable('the mail could not be sent ('.class_basename($error).')');
        }

        return self::answer(['email' => $email, 'expiresAt' => $expires->toIso8601ZuluString('millisecond')]);
    }

    /** Not expired, and asked for with the password the account still has. */
    private static function stillValid(EmailChange $change, User $user): bool
    {
        return CarbonImmutable::parse($change->expires_at)->isFuture()
            && hash_equals((string) $change->password_stamp, self::passwordStamp($user));
    }

    /**
     * The account's password stamp: the SHA-256 of the password's hash, which changes with the
     * password and gives out neither. Strapi keeps a random stamp renewed with each password instead.
     */
    private static function passwordStamp(User $user): string
    {
        return hash('sha256', (string) $user->getAuthPassword());
    }

    /** An address another account has as its address or username: either signs in as it. */
    private static function heldByAnother(string $email, User $user): bool
    {
        $address = mb_strtolower($email);

        return User::query()
            ->where(fn ($query) => $query->whereRaw('lower(email) = ?', [$address])->orWhereRaw('lower(username) = ?', [$address]))
            ->whereKeyNot($user->getKey())
            ->exists();
    }

    /**
     * The address as kept and compared, in lower case, or null when the value is not a plain ASCII
     * addr-spec (cms/tests/fixtures/email-address-vectors.json, which Strapi's check shares).
     */
    public static function normalAddress(mixed $value): ?string
    {
        // Checked before lower-casing, which maps some letters outside ASCII (a Kelvin sign) into it.
        if (! is_string($value) || preg_match(self::PRINTABLE_ASCII, $value) !== 1) {
            return null;
        }
        $address = strtolower($value);

        return self::isPlainAddress($address) ? $address : null;
    }

    private static function isPlainAddress(string $address): bool
    {
        if (strlen($address) > self::MAX_ADDRESS_CHARACTERS || substr_count($address, '@') !== 1) {
            return false;
        }
        [$local, $domain] = explode('@', $address);
        $labels = explode('.', $domain);
        foreach ($labels as $label) {
            if (preg_match(self::LABEL, $label) !== 1) {
                return false;
            }
        }

        return strlen($local) <= self::MAX_LOCAL_PART_CHARACTERS
            && preg_match(self::LOCAL_PART, $local) === 1
            && count($labels) >= 2
            && preg_match(self::DIGITS, (string) end($labels)) !== 1;
    }

    /** The confirming page's address, or null when it is not one to link to. */
    private static function linkBase(): ?string
    {
        return self::linkOf(config('account.email_change.url'));
    }

    /**
     * $url when it is one to link to: https, or http to a loopback host (local development alone,
     * as a code in a plain http link could be read on its way), with no query, fragment or
     * credentials. DeploymentCheck refuses any other in production.
     */
    public static function linkOf(mixed $url): ?string
    {
        if (! is_string($url) || filter_var($url, FILTER_VALIDATE_URL) === false) {
            return null;
        }
        $parts = parse_url($url);
        if (! is_array($parts) || ($parts['host'] ?? '') === '' || isset($parts['query']) || isset($parts['fragment']) || isset($parts['user']) || isset($parts['pass'])) {
            return null;
        }
        $scheme = $parts['scheme'] ?? '';
        $plainHere = $scheme === 'http' && in_array(strtolower($parts['host']), self::LOOPBACK_HOSTS, true);

        return $scheme === 'https' || $plainHere ? $url : null;
    }

    private static function countAttempt(User $user): ?JsonResponse
    {
        $key = 'email-change|'.$user->getKey();
        if (RateLimiter::hit($key, 3600) <= self::PER_HOUR) {
            return null;
        }

        return self::refusal(429, 'RateLimitError', 'Too many requests, please try again later.', ['Retry-After' => (string) max(1, RateLimiter::availableIn($key))]);
    }

    private static function send(string $to, string $subject, string $text): void
    {
        \Illuminate\Support\Facades\Mail::raw($text, function (\Illuminate\Mail\Message $message) use ($to, $subject): void {
            $message->to($to)->subject($subject);
        });
    }

    /** A notice about a change already made: its failure is logged, and the change stands. */
    private static function sendQuietly(string $to, string $subject, string $text): void
    {
        try {
            self::send($to, $subject, $text);
        } catch (Throwable $error) {
            Log::error('EmailChanges: the notice of a change could not be sent ('.class_basename($error).')');
        }
    }

    /** @param array<string, mixed> $data */
    private static function answer(array $data): JsonResponse
    {
        return new JsonResponse(['data' => $data], 200, ['Cache-Control' => 'no-store']);
    }

    private static function fieldRefusal(string $message): JsonResponse
    {
        return self::refusal(400, 'ValidationError', $message, [], ['errors' => [['path' => ['email'], 'message' => $message, 'name' => 'ValidationError']]]);
    }

    private static function unavailable(string $why): JsonResponse
    {
        // The reason alone: never the address, the code or a query's bindings.
        Log::error('EmailChanges: '.$why.'; answered 503');

        return self::refusal(503, 'ServiceUnavailableError', 'Service Unavailable');
    }

    /**
     * @param array<string, string> $headers
     * @param array<string, mixed> $details
     */
    private static function refusal(int $status, string $name, string $message, array $headers = [], array $details = []): JsonResponse
    {
        return new JsonResponse(
            ['data' => null, 'error' => ['status' => $status, 'name' => $name, 'message' => $message, 'details' => (object) $details]],
            $status,
            ['Cache-Control' => 'no-store'] + $headers,
        );
    }
}
