<?php

declare(strict_types=1);

namespace Tests\Feature\Deploy;

use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * The health route names the folder of the release whose code answered (App\Deploy\ReleaseHeader),
 * so the deploy's health check knows the new release answers and not the old one, which PHP's
 * realpath cache and OPcache can keep running a while after the switch (docs/DEPLOY.md).
 */
final class ReleaseHeaderTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
    }

    public function test_the_health_route_names_the_folder_of_the_release_that_answered(): void
    {
        $this->get('/api/_health')
            ->assertNoContent()
            ->assertHeader('Identgineer-Release', basename(base_path()));
    }

    public function test_no_other_answer_names_it(): void
    {
        foreach (['/api/pages', '/api/no-such-route', '/no-such-page', '/.well-known/security.txt'] as $path) {
            $this->get($path)->assertHeaderMissing('Identgineer-Release');
        }
    }
}
