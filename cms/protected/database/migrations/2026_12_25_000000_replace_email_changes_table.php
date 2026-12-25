<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Schema;

/*
 * The table of the changes of address this project kept before camis generated them. camis' own
 * migration has the name the earlier one had, so it never runs on a database that has the table; the
 * earlier table needs a password_stamp no write gives now, and holds back the deletion of an account
 * whose change waits. A database made by this version is left as it is.
 *
 * What waited (for half an hour at most) goes with the table: a change its account's new password
 * had voided there says so in that column alone, and its link would work again.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasColumn('email_changes', 'password_stamp')) {
            Schema::drop('email_changes');
        }
        // Not there either where a database without transactions for its schema was cut off here.
        if (! Schema::hasTable('email_changes')) {
            $generated = glob(__DIR__.'/*_create_email_changes_table.php') ?: [];
            if (count($generated) !== 1) {
                throw new RuntimeException('expected the one migration by which camis creates email_changes, found '.count($generated));
            }
            (require $generated[0])->up();
        }
    }

    public function down(): void
    {
        // The version before runs on this table: it answers a new change of address 503, and all else as ever.
    }
};
