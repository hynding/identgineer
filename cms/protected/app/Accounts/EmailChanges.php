<?php

declare(strict_types=1);

namespace App\Accounts;

use App\Models\EmailChange;
use App\Models\User;
use App\Support\CamisAccountAddresses;
use App\Support\StrapiAccountCredentials;
use App\Support\StrapiUsers;
use Carbon\CarbonImmutable;
use Closure;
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
 * holding the code's SHA-256 alone, a stamp of the account's password and address as they were, and
 * an expiry LIFETIME_MINUTES away. Following the link (ConfirmEmailChange) changes the address and
 * tells the old one again; camis then ends every session and token of the account and takes back a
 * reset code mailed to the old address (StrapiAccountCredentials), as after every such change. The
 * code works once, and not once a newer change is asked for (each request replaces the account's
 * change), the password or the address has changed, the account or the change is deleted, or the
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

    public const WRONG_PASSWORD = 'The provided current password is invalid';

    public const REFUSED_LINK = 'This link is not valid, or has expired';

    // 32 random bytes in base64url, without padding.
    private const CODE = '/\A[A-Za-z0-9_-]{43}\z/';

    /** The refusal of a value that is not a plain ASCII address, naming the form to write one in. */
    public const ASCII_ADDRESS = 'email must be a valid email in ASCII, an international domain in its xn-- form';

    /** The hosts a plain http link may name: this machine. */
    private const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

    public static function request(Request $request): JsonResponse
    {
        $user = $request->user();
        if (! $user instanceof User) {
            return self::refusal(403, 'ForbiddenError', 'Forbidden');
        }
        $body = $request->json()->all();
        // Refused before anything is kept, counted or sent.
        $email = CamisAccountAddresses::stored($body['email'] ?? null);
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
        if ($email === (CamisAccountAddresses::stored($current) ?? mb_strtolower($current))) {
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
            $done = self::transaction(fn () => self::apply($hash));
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

    /**
     * Runs $work in a transaction that reads what is committed as it goes, as camis' own of an
     * account do: at a default of repeatable read PostgreSQL would refuse one that waited for
     * another change of the account. Again when the database undoes it for a deadlock, as with a
     * refresh of the account's.
     *
     * @template T
     *
     * @param  Closure(): T  $work
     * @return T
     */
    private static function transaction(Closure $work): mixed
    {
        return DB::transaction(static function () use ($work): mixed {
            $connection = DB::connection();
            if ($connection->getDriverName() === 'pgsql' && $connection->transactionLevel() === 1) {
                $connection->statement('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
            }

            return $work();
        }, 3);
    }

    /** @return array{0: string, 1: string}|null the old and new address, or null for a refused code */
    private static function apply(string $hash): ?array
    {
        // The account's row first, as camis takes it for whatever changes or deletes an account.
        $ownerId = EmailChange::query()->where('token_hash', $hash)->value('owner_id');
        if ($ownerId === null || ! StrapiAccountCredentials::lock($ownerId)) {
            return null;
        }
        $change = EmailChange::query()->where('token_hash', $hash)->lockForUpdate()->first();
        // The lookup is by the hash, which no caller chooses; this compares it as a secret anyway.
        if ($change === null || ! hash_equals((string) $change->token_hash, $hash)) {
            return null;
        }
        $user = User::query()->whereKey($ownerId)->lockForUpdate()->first();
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
        StrapiAccountCredentials::save($user, $changes);

        return [$oldAddress, $newAddress];
    }

    private static function issue(User $user, string $email, string $link, bool $notifyOldAddress): JsonResponse
    {
        $code = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
        $expires = CarbonImmutable::now()->addMinutes(self::LIFETIME_MINUTES);
        try {
            $taken = self::heldByAnother($email, $user);
            $change = self::transaction(function () use ($user, $email, $code, $expires): ?EmailChange {
                // The account's row first, as confirming a change and deleting the account take it.
                if (! StrapiAccountCredentials::lock($user->getKey())) {
                    return null;
                }
                // One change at a time: a newer one replaces the account's older one and its code.
                EmailChange::query()->where('owner_id', $user->getKey())->delete();
                $change = new EmailChange;
                $change->forceFill([
                    'owner_id' => $user->getKey(),
                    'new_email' => $email,
                    'token_hash' => hash('sha256', $code),
                    'password_stamp' => self::credentialStamp($user),
                    'expires_at' => $expires,
                ])->save();

                return $change;
            });
        } catch (QueryException|PDOException $error) {
            return self::unavailable('the database failed ('.class_basename($error).')');
        }
        if ($change === null) {
            // The account was deleted meanwhile.
            return self::refusal(403, 'ForbiddenError', 'Forbidden');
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

    /** Not expired, and asked for by the account with the password and address it still has. */
    private static function stillValid(EmailChange $change, User $user): bool
    {
        return CarbonImmutable::parse($change->expires_at)->isFuture()
            && hash_equals((string) $change->password_stamp, self::credentialStamp($user));
    }

    /**
     * The SHA-256 of the account's id, its password's hash and its address, which changes with
     * either and gives out neither, and is no other account's. Strapi keeps one of the id and the
     * random stamp camis gives the account with each such change.
     */
    private static function credentialStamp(User $user): string
    {
        return hash('sha256', $user->getKey().'|'.$user->getAuthPassword().'|'.mb_strtolower((string) $user->email));
    }

    /**
     * An address another account has as its address or username: either signs in as it. Counted, not
     * looked up: a look-up stops at the first match, and tells by its time whether there is one.
     */
    private static function heldByAnother(string $email, User $user): bool
    {
        $address = mb_strtolower($email);

        return User::query()
            ->where(fn ($query) => $query->whereRaw('lower(email) = ?', [$address])->orWhereRaw('lower(username) = ?', [$address]))
            ->whereKeyNot($user->getKey())
            ->count() > 0;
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
