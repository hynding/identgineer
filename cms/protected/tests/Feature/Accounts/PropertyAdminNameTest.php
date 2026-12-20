<?php

declare(strict_types=1);

namespace Tests\Feature\Accounts;

use App\Filament\Resources\Properties\Pages\EditProperty;
use App\Models\AdminUser;
use App\Models\Property;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Filament\Facades\Filament;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Livewire\Livewire;
use Tests\TestCase;

/**
 * A property's name in the admin panel: any script, as on the API, and never one with no visible
 * character. The admin form saves through the model, which RequireVisiblePropertyName's route
 * middleware does not see, so the model refuses such a name itself.
 */
final class PropertyAdminNameTest extends TestCase
{
    use RefreshDatabase;

    private Property $property;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        $admin = AdminUser::forceCreate(['firstname' => 'Admin', 'email' => 'admin@example.test', 'is_active' => true]);
        $admin->assignRole('super-admin');
        $this->actingAs($admin, 'admin');
        Filament::setCurrentPanel(Filament::getPanel('admin'));
        $owner = User::factory()->create(['username' => 'alice']);
        $this->property = Property::query()->create(['name' => 'Shop', 'domain' => 'shop.example.com', 'retention_days' => 180, 'active' => true, 'owner_id' => $owner->getKey()]);
    }

    public function test_the_admin_form_saves_a_name_in_any_script(): void
    {
        foreach (['Мой магазин', 'é', '日本', 'متجر', "Shop\u{200b}Two"] as $name) {
            Livewire::test(EditProperty::class, ['record' => $this->property->getRouteKey()])
                ->fillForm(['name' => $name])
                ->call('save')
                ->assertHasNoFormErrors();
            $this->assertSame($name, $this->property->refresh()->name);
        }
    }

    public function test_the_admin_form_refuses_a_name_with_no_visible_character_in_words(): void
    {
        foreach (["\u{200b}", "\u{3164}", "\u{2800}", "\u{e0020}\u{e007f}", " \u{200b}\u{a0} "] as $name) {
            Livewire::test(EditProperty::class, ['record' => $this->property->getRouteKey()])
                ->fillForm(['name' => $name])
                ->call('save')
                ->assertHasErrors()
                ->assertSee('name must hold a visible character');
            $this->assertSame('Shop', $this->property->refresh()->name);
        }
    }

    public function test_a_model_save_from_anywhere_else_refuses_it_too(): void
    {
        $this->expectException(\Illuminate\Validation\ValidationException::class);
        $this->property->update(['name' => "\u{200b}\u{200c}"]);
    }
}
