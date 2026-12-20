<?php

declare(strict_types=1);

namespace App\Accounts;

use App\Models\Property;
use Illuminate\Validation\ValidationException;

/**
 * Whether a property's name holds a character a reader sees: one of white space, controls and
 * default-ignorable characters alone (zero-width spaces, direction marks, a soft hyphen, fillers,
 * variation selectors, tags) reads as no name. Strapi's check is the same
 * (src/middlewares/require-visible-property-name.ts), held to
 * packages/tracking/src/testing/property-name-vectors.json.
 */
final class PropertyNames
{
    /** The refusal of a name with no visible character. */
    public const INVISIBLE = 'name must hold a visible character';

    // The table both back ends share, generated from one pinned Unicode version
    // (cms/scripts/invisible-name-table.ts), not PCRE's own \p{M} and \p{Cf}, whose version differs.
    private const INVISIBLE_NAME = '/\A'.InvisibleNameTable::CHARACTERS.'*\z/u';

    public static function isVisible(string $name): bool
    {
        // Text that is not UTF-8 matches nothing, and is refused as holding nothing to read.
        return preg_match(self::INVISIBLE_NAME, $name) === 0;
    }

    /**
     * Refuses such a name in every model save: RequireVisiblePropertyName answers the API's routes
     * before this, and the admin panel's form, the MCP tools and code added later save through the
     * model. The admin form shows a field's error under its path in the form, `data.name`.
     */
    public static function register(): void
    {
        Property::saving(static function (Property $property): void {
            $name = $property->getAttribute('name');
            if ($property->isDirty('name') && is_string($name) && ! self::isVisible($name)) {
                throw ValidationException::withMessages(['name' => self::INVISIBLE, 'data.name' => self::INVISIBLE]);
            }
        });
    }
}
