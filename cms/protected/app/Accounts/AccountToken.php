<?php

declare(strict_types=1);

namespace App\Accounts;

use Laravel\Sanctum\PersonalAccessToken;

/** Sanctum's token, stored only while the credentials it is issued for are the account's. */
final class AccountToken extends PersonalAccessToken
{
    protected $table = 'personal_access_tokens';

    public function save(array $options = []): bool
    {
        return $this->exists
            ? parent::save($options)
            : CredentialChanges::issue($this, fn (): bool => parent::save($options));
    }
}
