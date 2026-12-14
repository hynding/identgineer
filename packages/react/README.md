# @identgineer/react

React components for the `idg-` web components of
[`@identgineer/components`](https://github.com/hynding/identgineer/blob/main/packages/components/README.md):
one typed component for each of the 62 elements. A wrapper is the element and nothing more: it adds
no markup, no state and no style, and every `--idg-*` token, theme, design, layout and UX mode of
[`@identgineer/tokens`](https://github.com/hynding/identgineer/blob/main/packages/tokens/README.md)
applies to it as to the bare element.

`@identgineer` is a placeholder scope and nothing is published yet (see the
[packages guide](https://github.com/hynding/identgineer/blob/main/docs/PACKAGES.md)); install the
packed tarballs, as the example app does.

## Use it

```tsx
import { useRef, useState } from "react";
import { IdgButton, IdgInput } from "@identgineer/react";

export function Name() {
  const [name, setName] = useState("");
  const input = useRef<HTMLIdgInputElement>(null);
  return (
    <form>
      <IdgInput
        ref={input}
        name="name"
        value={name}
        spellcheck="false"
        onIdgInput={(event) => setName(event.detail.value)}
      />
      <IdgButton variant="primary" type="submit" disabled={name === ""}>
        Save
      </IdgButton>
    </form>
  );
}
```

The page also needs the stylesheets of `@identgineer/tokens` and the variation attributes on the
root element, as for the bare elements (see the components guide). Bring the stylesheet in from a
stylesheet of your own, as the example app does in `src/styles.css`, which a bundler resolves:

```css
@import "@identgineer/tokens/css";
```

A TypeScript import of it (`import "@identgineer/tokens/css"`) is not what to write: under
TypeScript 6 with Vite's client types it is error TS2882, because the package is a stylesheet, not a
module with types.

## Peer dependencies

`react`, `^18.2.0 || ^19.0.0`. `react-dom` is not a peer: no file of the package imports it (an app
that renders needs it anyway, and it is a development dependency here, for the tests). Types come
from `@types/react`, which is an optional peer dependency, of the same range. Both majors are tested: the example app is built, type-checked
and driven in a browser against React 18.3 and React 19.3 (CI runs the two side by side), and the
unit tests of the wrapper run against 19.3. Nothing else of React is used than `forwardRef`,
`createElement` and the hooks, which both majors have. The components themselves need a browser
with custom elements and shadow DOM.

`@identgineer/components` is a dependency of the wrappers, not a peer, at the exact version they were
generated from (written `0.0.0` in the tarball). Install the wrappers and you have the elements. Do
not install a second, different copy of `@identgineer/components` beside them: both would carry the
`idg-` elements, and the copy that defines a tag first keeps it, with no error, so the element would
come from one version and its wrapper's types from the other. If your app uses the components
directly as well, keep it at the version the wrappers ask for.

## What a wrapper does

- **Properties are set as properties, never as attributes**, except `form` (on the eight form
  controls, to name a form elsewhere on the page) and the button's `name`, which the elements declare
  as attributes only and the wrapper sets as attributes. A boolean, an object or a function
  arrives as itself, and `disabled={false}` is `false`: the attribute `disabled="false"` would read as
  true. The two text controls keep their string properties: `<IdgInput spellcheck="false" />` turns
  spell checking off, and `spellcheck={false}` is a type error. A property is written only when the
  element does not already hold the value, so the prop is the truth: a value the element changed
  itself is written back by the next render, which is how `value={state}` is controlled. A prop that
  is no longer given puts back the value the element had before the wrapper first wrote it.
- **Events are `on…` props, typed.** The event `idgChange` is the prop `onIdgChange`, and its handler
  receives the `CustomEvent` with its `detail` and `target` typed by the element, as `JSX.IdgInput` of
  the components declares them. The listener is added when the element mounts and removed when it
  unmounts; a handler that changes between renders is called as it is now, without listening again.
  Events do not go through React's synthetic system, so `event.stopPropagation()` is the DOM's.
- **A ref is the element.** `ref` takes an object or a callback of the element's own type
  (`HTMLIdgInputElement`), so its methods (`showModal()` of the dialog) are typed. A callback ref
  that returns a cleanup function has it called when the element unmounts, in place of the ref being
  called with `null`: that is called in React 18 as well as 19, because the wrapper calls it itself
  (React 18 ignores a callback ref's return value). The two text
  controls are not assignable to `HTMLElement` for the compiler (their `spellcheck` and
  `autocapitalize` are strings); `instanceof HTMLElement` narrows them to `never`, so write
  `instanceof Element` or check `localName`.
- **Children and slots are children.** `<span slot="end">…</span>` inside an `IdgInput` fills its
  `end` slot. Any attribute the element does not own is passed on as an attribute (`id`, `aria-*`,
  `data-*`, `slot`, `title`), and so are `style` and React's own event props such as `onClick`.
  `className` adds its classes to the element without taking away the ones the element gives itself.

## Controlled, and only controlled

A prop is the truth: when an element changes a property of its own, the next render of the wrapper
writes the prop's value back, because the wrapper writes a property whenever the element does not
hold it. Two cases that surprise:

- A dialog that the user closes (Escape, the backdrop, the close button) with `open={true}` given is
  open again at the next render, unless the handler keeps the state in step.
- `checked={false}` on a checkbox that the user checks is unchecked again at the next render.

So give the state, and update it from the event. A dialog:

```tsx
import { useState } from "react";
import { IdgButton, IdgDialog } from "@identgineer/react";

export function Confirm() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IdgButton onClick={() => setOpen(true)}>Delete</IdgButton>
      <IdgDialog heading="Delete it?" open={open} onIdgClose={() => setOpen(false)}>
        This cannot be undone.
      </IdgDialog>
    </>
  );
}
```

A checkbox:

```tsx
import { useState } from "react";
import { IdgCheckbox } from "@identgineer/react";

export function Agree() {
  const [checked, setChecked] = useState(false);
  return (
    <IdgCheckbox checked={checked} onIdgChange={(event) => setChecked(event.detail.checked)}>
      I agree
    </IdgCheckbox>
  );
}
```

There is no uncontrolled form of a property: leave the prop out and the wrapper never writes it,
which leaves the element to itself (the example opens its dialog through a ref and `showModal()`).
A prop that is removed puts back the value the element had before the wrapper first wrote it.

## An element that script makes

`toast()` makes its `<idg-toast>` elements itself, so no wrapper names them. The package exports a
`toast` for that: it defines `idg-toast-region` and `idg-toast` (once) and then shows the toast, and
returns its handle. Call it from an event handler or an effect, not while rendering. The types
`ToastOptions`, `ToastHandle` and `ToastAction` are exported too.

```tsx
import { IdgButton, IdgToastRegion, toast } from "@identgineer/react";

export function Notify() {
  return (
    <>
      <IdgToastRegion position="bottom-end" />
      <IdgButton onClick={() => toast({ title: "Saved", variant: "success" })}>Save</IdgButton>
    </>
  );
}
```

Like a wrapper, it names the elements it needs through their own entries, so a page that never calls
it does not bundle them.

## Only what you use

The package has one entry, `@identgineer/react`, and `"sideEffects": false`. Each wrapper is in its
own module and defines its element, and the elements it uses, through the per-element entry of the
components (`@identgineer/components/custom-elements/idg-input`), when the wrapper's module is
loaded. A bundler that drops a wrapper you do not import therefore drops its element and that
element's styles with it.

## Server rendering

Importing the package in Node does not throw, and nothing is defined there (there is no custom
element registry): a test imports it, and renders wrappers with `renderToString`, in Node.

What is supported on a server: rendering a wrapper to its tag, with its children and the attributes
it passes on (`id`, `aria-*`, `data-*`, `slot`). What is not: the element's shadow DOM is not
rendered (no declarative shadow DOM), and properties and event props are applied in the browser, so
the server's markup holds none of them (not even `disabled` or `value`). Content that is the
element's own, such as its label or a placeholder, appears when the element is defined in the
browser. A page that must not flash unstyled should render those elements on the client only.

### Hydration

Each wrapper's host element is rendered with `suppressHydrationWarning`. What that hides is React's
warning about a difference between the server's markup and the client's for the attributes of that
one element: the attributes you give it (`id`, `aria-*`, `data-*`) and what the element adds to
itself when it is defined, which React would otherwise report (a class such as `hydrated`, or
ARIA attributes). It does not reach the element's children, and a mismatch in text content inside it
is still reported. It also hides a mistake of your own in those attributes, so look at them yourself
if the first paint looks wrong.

Two things differ between the server's markup and the page once it is hydrated, and neither is
reported: `className` is not in the server's markup (classes are applied in the browser, together
with the properties), and until hydration the element shows its defaults, since no property or event
prop has been applied. After hydration the properties are the ones given. This is tested against the
wrappers' own markup in React 19 (hydrating server markup logs no warning and leaves the right
properties) and in a browser against a development build of the example in both React 18 and 19.

## How the wrappers are made

They are generated, and committed (`src/generated`): `pnpm --filter @identgineer/react generate`
(also run by the package's build) reads which elements the components declare, and the names of
their properties and events, from `packages/components/src/components.d.ts`, which Stencil writes
and the repository commits. Types are not copied: every wrapper takes its props from
`JSX.<Element>` of `@identgineer/components`, so they cannot differ from the element's. A test fails
when a committed wrapper differs from what the declarations generate (a component added or removed,
a property or an event renamed), and CI's `git diff --exit-code` after the build catches a change
that was not committed.

The alternative was Stencil's own React output target. It was not used: it adds a dependency and a
build target to the components' Stencil config, whose outputs are what the site and the components'
tarball hold, and its wrappers carry types of their own beside the components'. This generator is a
page of code in this package, adds no dependency, and changes nothing the components build.
