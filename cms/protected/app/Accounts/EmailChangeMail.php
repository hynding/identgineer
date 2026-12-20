<?php

declare(strict_types=1);

namespace App\Accounts;

/**
 * The mails of a change of address, as [subject, text]: plain text alone, so nothing a request
 * gave (an address) is ever read as markup. protected/src/email-change/mail.ts sends the same words.
 */
final class EmailChangeMail
{
    /** @return array{0: string, 1: string} to the new address, which no account holds */
    public static function link(string $link, int $minutes): array
    {
        return ['Confirm your new address', "Someone, most likely you, asked to make this the address of an Identgineer account.\n\n"
            ."To make the change, open this link within {$minutes} minutes:\n\n{$link}\n\n"
            ."The link works once. If you did not ask for this, ignore this mail: nothing changes.\n"];
    }

    /** @return array{0: string, 1: string} to the new address, which another account holds */
    public static function taken(): array
    {
        return ['Your address was given for an account change', "Someone asked to make this the address of an Identgineer account, but an account already uses this address, so nothing has changed.\n\n"
            ."If it was you, sign in with this address instead. If not, ignore this mail.\n"];
    }

    /** @return array{0: string, 1: string} to the old address, when a change is asked for */
    public static function asked(string $newAddress, int $minutes): array
    {
        return ['A change of your account\'s address was asked for', "Someone signed in to your Identgineer account asked to change its address to {$newAddress}.\n\n"
            ."The change happens only if the link sent to that address is opened within {$minutes} minutes. "
            ."If this was not you, change your password now: that cancels the change and signs out every other session.\n"];
    }

    /** @return array{0: string, 1: string} to the old address, once the change is made */
    public static function changed(string $newAddress): array
    {
        return ['Your account\'s address has changed', "The address of your Identgineer account is now {$newAddress}, and every session was signed out. "
            ."Mail about the account goes to that address from now on.\n\n"
            ."If you did not make this change, someone else may hold your account: contact the site's operator.\n"];
    }
}
