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

    // Controls and white space up to U+00A0, then the default-ignorable characters, the other white
    // space, the blank braille pattern and the object replacement character, by code point; then
    // the marks, which have no base character to sit on alone, and the format characters.
    private const INVISIBLE_NAME = '/\A[\x00-\x20\x7f-\xa0\x{ad}\x{34f}\x{61c}\x{115f}\x{1160}\x{1680}\x{17b4}\x{17b5}\x{180b}-\x{180f}\x{2000}-\x{200f}\x{2028}-\x{202f}\x{205f}-\x{206f}\x{2800}\x{3000}\x{3164}\x{fe00}-\x{fe0f}\x{feff}\x{ffa0}\x{fff0}-\x{fffc}\x{1bca0}-\x{1bca3}\x{e0000}-\x{e0fff}\p{M}\p{Cf}]*\z/u';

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
