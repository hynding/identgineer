<?php

declare(strict_types=1);

namespace App\Accounts;

use App\Models\User;
use App\Support\StrapiError;
use App\Support\StrapiHashes;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Laravel\Sanctum\Sanctum;

/**
 * No token outlives a change of its account's credentials, its password or its address, wherever
 * the change is made; protected/src/credential-change/ is the same on Strapi, whose tokens are
 * stateless.
 *
 * Every change saved through the User model ends the account's sessions and tokens once it is
 * written. A sign-in checks the password it read some time before it stores its token, and the
 * change may be written and the tokens ended in between. So a token is stored (AccountToken) in a
 * transaction that holds the account's row, and only while the row's password and address are those
 * the request first read: a change written before finds the token refused, and one that waits for
 * the row ends the token with the rest. A session's token is stored only while the session is
 * there, holding its row too, so a refresh beside a change, which may read the account after the
 * change is written but before its sessions are ended, holds nothing either.
 *
 * A password is written only over the one it was read with: neither a password change nor a hash
 * brought to the configured cost (StrapiHashes), each checked with the old password, undoes a
 * change made meanwhile. It is written with the end of the sessions, in one transaction. Held to every point between two queries by
 * tests/Feature/Accounts/CredentialChangeTest.php.
 */
final class CredentialChanges
{
    private const CHANGED = 'The account\'s password or address has just been changed';

    private const SESSION = 'session:';

    /**
     * For each request, the credentials of each account as it first read them, or as it last wrote
     * them itself.
     *
     * @var \WeakMap<Request, array<int|string, array{credentials: array{string, string}, own: bool}>>|null
     */
    private static ?\WeakMap $held = null;

    public static function register(): void
    {
        Sanctum::usePersonalAccessTokenModel(AccountToken::class);
        User::retrieved(fn (User $user) => self::hold($user, own: false));
        User::created(fn (User $user) => self::hold($user, own: false));
        User::updating(fn (User $user) => self::writePassword($user));
        User::updated(fn (User $user) => self::changed($user));
    }

    /** Ends every session of an account, with every token. */
    public static function endSessions(int|string $userId): void
    {
        // Until none is left: a refresh under way opens a session's successor this statement does
        // not see, but waits for the session it replaces, so the next one finds the successor.
        do {
            $ended = DB::table('strapi_sessions')->where('user_id', $userId)->delete();
        } while ($ended > 0);
        // After the sessions: a session's token is stored holding the session's row.
        AccountToken::query()->where('tokenable_type', (new User)->getMorphClass())->where('tokenable_id', $userId)->delete();
    }

    /**
     * Stores a new token by $save while the credentials it is issued for are the account's, or
     * refuses the request.
     *
     * @param  Closure(): bool  $save
     */
    public static function issue(AccountToken $token, Closure $save): bool
    {
        if ($token->getAttribute('tokenable_type') !== (new User)->getMorphClass()) {
            return $save();
        }
        $userId = $token->getAttribute('tokenable_id');
        $name = (string) $token->getAttribute('name');
        $session = str_starts_with($name, self::SESSION) ? substr($name, strlen(self::SESSION)) : null;
        $held = self::heldBy(request())[$userId] ?? null;
        $saved = DB::transaction(function () use ($userId, $session, $held, $save): ?bool {
            // Changes nothing, and takes the row on every database: SQLite, which has no row locks,
            // lets one transaction write at a time, from its first write.
            DB::table('users')->where('id', $userId)->update(['id' => DB::raw('id')]);
            $row = DB::table('users')->where('id', $userId)->lockForUpdate()->first(['password', 'email']);
            if ($row === null || ($held !== null && $held['credentials'] !== self::credentials($row->password, $row->email))) {
                return null;
            }
            if ($session !== null && DB::table('strapi_sessions')->where('session_id', $session)->lockForUpdate()->first(['id']) === null) {
                return null;
            }

            return $save();
        }, 3);
        if ($saved !== null) {
            return $saved;
        }
        // Opened for this token, and its refresh token was never sent.
        DB::table('strapi_sessions')->where('session_id', $session)->delete();

        throw self::refusal($held['own'] ?? false);
    }

    /** Answered as the request would be had it come after the change. */
    private static function refusal(bool $ownChange): StrapiError
    {
        return match (true) {
            $ownChange => new StrapiError(401, 'UnauthorizedError', self::CHANGED),
            request()->is('*/auth/refresh') => new StrapiError(401, 'UnauthorizedError', 'Invalid refresh token'),
            default => StrapiError::validation('Invalid identifier or password'),
        };
    }

    /** @return array{string, string} */
    private static function credentials(mixed $password, mixed $email): array
    {
        return [(string) $password, mb_strtolower((string) $email)];
    }

    /** @return array<int|string, array{credentials: array{string, string}, own: bool}> */
    private static function heldBy(Request $request): array
    {
        return self::$held[$request] ?? [];
    }

    private static function hold(User $user, bool $own): void
    {
        $request = request();
        $row = $user->getAttributes();
        // A command or a job, which may read every account, issues no token to who signs in.
        if ($request->route() === null || ! array_key_exists('password', $row) || ! array_key_exists('email', $row)) {
            return;
        }
        $held = self::heldBy($request);
        if ($own || ! isset($held[$user->getKey()])) {
            $held[$user->getKey()] = ['credentials' => self::credentials($row['password'], $row['email']), 'own' => $own];
            self::$held ??= new \WeakMap;
            self::$held[$request] = $held;
        }
    }

    /**
     * Before an account is saved with a new password: the password is written here instead, over the
     * one it was read with or not at all, and the sessions ended with it. Not with a new address or
     * username, whose unique index may refuse the whole save: changed() ends the sessions then.
     */
    private static function writePassword(User $user): void
    {
        if (! $user->isDirty('password') || $user->isDirty(['email', 'username']) || ! array_key_exists('password', $user->getRawOriginal())) {
            return;
        }
        DB::transaction(function () use ($user): void {
            $written = DB::table('users')->where('id', $user->getKey())->where('password', $user->getRawOriginal('password'))
                ->update(['password' => $user->getAttributes()['password']]);
            if ($written !== 1) {
                throw new StrapiError(400, 'ApplicationError', self::CHANGED);
            }
            if (! self::isTheSamePassword($user)) {
                self::endSessions($user->getKey());
            }
        }, 3);
        // The save that goes on writes the rest: a password written after this one stays.
        $user->syncOriginalAttribute('password');
        self::hold($user, own: true);
    }

    /** After an account is saved with a new address, or a new password beside one. */
    private static function changed(User $user): void
    {
        $email = $user->wasChanged('email') && mb_strtolower((string) $user->getRawOriginal('email')) !== mb_strtolower((string) $user->email);
        if ($email || $user->wasChanged('password')) {
            self::hold($user, own: true);
            self::endSessions($user->getKey());
        }
    }

    /** Whether the new hash is of the password the request sent, brought to the configured cost. */
    private static function isTheSamePassword(User $user): bool
    {
        $before = StrapiHashes::fromBcryptjs($user->getRawOriginal('password'));
        if ($before === null || ! Hash::needsRehash($before)) {
            return false;
        }
        foreach (['password', 'currentPassword'] as $field) {
            $sent = request()->json($field);
            if (is_string($sent) && password_verify($sent, $before) && password_verify($sent, (string) $user->getAuthPassword())) {
                return true;
            }
        }

        return false;
    }
}
