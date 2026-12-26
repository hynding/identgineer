<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/*
 * What waited in the table of the changes of address this project kept before camis generated them,
 * known by its password_stamp. camis' own migration, which runs after this one, makes that table anew
 * only where it is empty: with rows in it, it could be anyone's, and the deploy would stop there.
 *
 * They waited for half an hour at most, and are asked for again. None could be carried over: a change
 * its account's new password had voided says so in that column alone, and its link would work again.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasColumn('email_changes', 'password_stamp')) {
            DB::table('email_changes')->delete();
        }
    }

    public function down(): void
    {
        // Nothing to put back: the version before asks for them anew as well.
    }
};
