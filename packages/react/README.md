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
import "@identgineer/tokens/css";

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
root element, as for the bare elements (see the components guide).

## Peer dependencies

`react` and `react-dom`, `^18.2.0 || ^19.0.0`. Types come from `@types/react`, which is an optional
peer dependency, of the same range. Both majors are tested: the example app is built, type-checked
and driven in a browser against React 18.3 and React 19.3 (CI runs the two side by side), and the
unit tests of the wrapper run against 19.3. Nothing else of React is used than `forwardRef`,
`createElement` and the hooks, which both majors have. The components themselves need a browser
with custom elements and shadow DOM.

## What a wrapper does

- **Properties are set as properties, never as attributes.** A boolean, an object or a function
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
  (`HTMLIdgInputElement`), so its methods (`showModal()` of the dialog) are typed. The two text
  controls are not assignable to `HTMLElement` for the compiler (their `spellcheck` and
  `autocapitalize` are strings); `instanceof HTMLElement` narrows them to `never`, so write
  `instanceof Element` or check `localName`.
- **Children and slots are children.** `<span slot="end">…</span>` inside an `IdgInput` fills its
  `end` slot. Any attribute the element does not own is passed on as an attribute (`id`, `aria-*`,
  `data-*`, `slot`, `title`), and so are `style` and React's own event props such as `onClick`.
  `className` adds its classes to the element without taking away the ones the element gives itself.

## An element that script makes

`toast()` of `@identgineer/components` makes its `<idg-toast>` elements itself, so no wrapper names
them, and a wrapper defines only its own element and the ones its template uses: `IdgToastRegion`
does not define `idg-toast`. Define it with the entry the wrappers are built on, once:

```ts
import { defineCustomElement } from "@identgineer/components/custom-elements/idg-toast";

defineCustomElement();
```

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
