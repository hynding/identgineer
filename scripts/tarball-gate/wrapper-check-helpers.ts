// What the consumer project's type checks of the wrapper packages share: the helper types that state a
// fact, and the facts about `toast`, which both packages export and neither may let turn into `any`.

export const TYPE_HELPERS = `
type IsAny<Value> = 0 extends 1 & Value ? true : false;
type Same<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2
    ? true
    : false;
type Holds<Fact extends true> = Fact;
`;

/**
 * The import and the facts for `toast`: it is a function of the components' options that returns the
 * components' handle, so a type that decayed to `any` (a missing declaration, a broken import) would
 * accept any argument and return anything, and passes none of these.
 */
export function toastChecks(specifier: string): { importLine: string; block: string } {
  const facts = [
    "Holds<Same<IsAny<typeof toast>, false>>",
    "Holds<Same<IsAny<ToastOptions>, false>>",
    "Holds<Same<IsAny<ToastHandle>, false>>",
    "Holds<Same<Parameters<typeof toast>, [options: ToastOptions]>>",
    "Holds<Same<ReturnType<typeof toast>, ToastHandle>>",
    'Holds<Same<ToastOptions["title"], string>>',
    'Holds<Same<ToastHandle["dismiss"], () => void>>',
  ];
  return {
    importLine: `import { toast, type ToastHandle, type ToastOptions } from "${specifier}";`,
    block: `export type ToastChecks = [\n  ${facts.join(",\n  ")},\n];`,
  };
}
