# @identgineer/vue

Vue 3 components for the `idg-` web components of
[`@identgineer/components`](https://github.com/hynding/identgineer/blob/main/packages/components/README.md):
one typed component for each of the 62 elements. A wrapper is the element and nothing more: it adds
no markup, no state and no style, and every `--idg-*` token, theme, design, layout and UX mode of
[`@identgineer/tokens`](https://github.com/hynding/identgineer/blob/main/packages/tokens/README.md)
applies to it as to the bare element.

`@identgineer` is a placeholder scope and nothing is published yet (see the
[packages guide](https://github.com/hynding/identgineer/blob/main/docs/PACKAGES.md)); install the
packed tarballs, as the example app does.

## Use it

```vue
<script setup lang="ts">
import { ref } from "vue";
import { IdgButton, IdgInput } from "@identgineer/vue";

const name = ref("");
</script>

<template>
  <form>
    <IdgInput v-model="name" name="name" spellcheck="false" />
    <IdgButton variant="primary" type="submit" :disabled="name === ''">Save</IdgButton>
  </form>
</template>
```

Import the wrappers you use and name them in the template as you name any component: no plugin,
no `app.component`, and no setting of the compiler. `<IdgInput>` and `<idg-input>` both resolve to
the import of a `<script setup>`; without one, register it as you would any component:

```ts
import { createApp, h } from "vue";
import { IdgInput } from "@identgineer/vue";

const app = createApp({ render: () => h(IdgInput, { name: "name", spellcheck: "false" }) });
app.component("IdgInput", IdgInput);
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

### `isCustomElement`

The wrappers work whether or not the app sets `compilerOptions.isCustomElement`, and never cause
Vue's "Failed to resolve component" warning. The setting only changes what a tag you write by hand
means: with `isCustomElement: (tag) => tag.startsWith("idg-")`, `<idg-input>` is the bare element
(no typed props, no `v-model`, no named slots), and `<IdgInput>` is still the wrapper. Use the
wrappers, and leave the setting alone, to have the types.

## Peer dependencies

`vue`, `^3.5.42`. The floor is 3.5.42 because Vue 3.4 and 3.5 below it carry a high advisory in
`@vue/server-renderer` (GHSA-g2v6-rqmx-r4w6) that only 3.5.42 and later fix, and because Vue 3.4 has
no Trusted Types support (see below). The wrappers use only `defineComponent`, `h`, `cloneVNode`,
`ref`, the watchers and the lifecycle hooks. The range is tested at its floor and at the newest
version tried: the example app is built, type-checked with `vue-tsc` and driven in a browser against
Vue 3.5.42 and Vue 3.5.47 (CI runs the two side by side), and the unit tests of the wrapper run
against 3.5.47. The components themselves need a browser with custom elements and shadow DOM.

`@identgineer/components` is a dependency of the wrappers, not a peer, at the exact version they were
generated from (written `0.0.0` in the tarball). Install the wrappers and you have the elements. Do
not install a second, different copy of `@identgineer/components` beside them: both would carry the
`idg-` elements, and the copy that defines a tag first keeps it, with no error, so the element would
come from one version and its wrapper's types from the other. If your app uses the components
directly as well, keep it at the version the wrappers ask for.

## What a wrapper does

- **Properties are set as properties, never as attributes.** A boolean, an object or a function
  arrives as itself, and `:disabled="false"` is `false`: the attribute `disabled="false"` would read
  as true. The two text controls keep their string properties: `<IdgInput spellcheck="false" />` turns
  spell checking off, and `:spellcheck="false"` is a type error. `form`, and the `name` of the button,
  are the exception: the element has no property for them that would do the same (`el.form` is the
  form the element is in), so they are set as attributes. A bare attribute is `true` for a boolean
  property, as for any Vue component (`<IdgButton disabled>`). A prop that is no longer given puts
  back the value the element had before the wrapper first wrote it.
- **Events are emits, typed.** The event `idgChange` is `@idg-change` (and the prop `onIdgChange`),
  and its handler receives the `CustomEvent` with its `detail` and `target` typed by the element, as
  `JSX.IdgInput` of the components declares them. Only the element's own events are emitted: an event
  of an element inside it that bubbles up (a nested input's `idgInput` reaching the tabs around it)
  is not the wrapper's, and is not passed on, so `event.target` is always the element. The listener
  is added when the element mounts and removed when it unmounts.
- **A ref is the component, and its `$el` is the element**, typed as the element
  (`HTMLIdgDialogElement`), so its methods (`showModal()`) are typed. The two text controls are not
  assignable to `HTMLElement` for the compiler (their `spellcheck` and `autocapitalize` are strings);
  `instanceof HTMLElement` narrows them to `never`, so write `instanceof Element` or check
  `localName`.
- **Slots: the default one, and the element's named ones.** `<template #end>…</template>` fills the
  `end` slot of an `IdgInput`: the wrapper puts `slot="end"` on each element the template renders,
  and wraps loose text in a `<span slot="end">`. The names of the element's slots are not checked
  by the types. Writing `<span slot="end">` yourself in the default slot does the same. A component
  of your own placed in a named slot must render a single root that passes attributes on (no
  `inheritAttrs: false`, no fragment): the `slot` attribute goes on the vnode the template renders,
  and a component that does not hand it to its root puts its content in the default slot. Wrap the
  component in an element, `<template #end><span><MyIcon /></span></template>`, which carries it.
- **Attributes the element does not own are passed on** (`id`, `aria-*`, `data-*`, `title`; the
  types accept `data-testid` and the `dataTestid` that the template checker sees it as), and so
  are `style` and Vue's own listeners such as `@click`. `class` adds its classes to the element
  without taking away the ones the element gives itself (a class that Vue wrote would replace them).

## `v-model`

Eight elements have a `v-model`, and no other. Each pairs one property with the one event that
reports the user's change of it, and the pair is a reviewed table of the generator, checked against
the components' declarations (a rename fails the build of the wrappers, not your page):

| Element               | `v-model` is | Updated by  |
| --------------------- | ------------ | ----------- |
| `<IdgInput>`          | `value`      | `idgInput`  |
| `<IdgTextarea>`       | `value`      | `idgInput`  |
| `<IdgSelect>`         | `value`      | `idgChange` |
| `<IdgRadioGroup>`     | `value`      | `idgChange` |
| `<IdgTabs>`           | `value`      | `idgChange` |
| `<IdgPropertyPicker>` | `value`      | `idgChange` |
| `<IdgCheckbox>`       | `checked`    | `idgChange` |
| `<IdgSwitch>`         | `checked`    | `idgChange` |

`v-model="x"` is `modelValue` and `@update:modelValue`; `v-model:value="x"` (or `v-model:checked`)
is the same pair under the property's own name. The two text controls follow each keystroke
(`idgInput`), as Vue's own `v-model` of an `<input>` does; the others change once, when the user
chooses. A model whose type is the property's: `string` for `value`, `boolean` for `checked`.

The modifiers of `v-model` work on the two text controls as they do on an `<input>`: `.trim` gives
the parent the trimmed text, `.number` gives it a number (the leading number of the text, as Vue's
own does), and `.lazy` updates the model when the element commits (`idgChange`) and not on each
keystroke. The wrapper leaves the text the user typed alone while the model stands for it (the
trailing space of `"a b "`, the `.` of `"1."`), as Vue's own `v-model` does, and the element's
`value` stays a string; with `.trim`, the field's text is trimmed when the element commits it
(`idgChange`), as Vue's own trims an `<input>` on `change`. `v-model:value.trim` is accepted too.
The modifiers are props of the wrapper, so they never reach the element as attributes. On the other
six elements Vue itself applies `.trim` and `.number` to the value the wrapper gives the parent
(`<IdgSelect v-model.number>` gives a number when the option's value is one), and `.lazy` changes
nothing: they update once, when the user chooses.

`v-model` and an explicit `value` (or `checked`) on one element are two sources for one property:
the explicit prop wins and the model is never written, which leaves the state and the element
apart. Do not give both; in development the wrapper logs a warning once (the code is dropped from a
production build). It tells development from production by `process.env.NODE_ENV`, which a bundler
replaces, as Vue's own bundler build does: like Vue's, the package is for a bundler, and a page
that loads it without one fails on `process`.

```vue
<script setup lang="ts">
import { ref } from "vue";
import { IdgCheckbox, IdgRadio, IdgRadioGroup, IdgSelect } from "@identgineer/vue";

const agreed = ref(false);
const plan = ref("free");
const topic = ref("question");
</script>

<template>
  <IdgCheckbox v-model="agreed">I agree</IdgCheckbox>
  <IdgRadioGroup v-model="plan" accessible-label="Plan">
    <IdgRadio value="free">free</IdgRadio>
    <IdgRadio value="team">team</IdgRadio>
  </IdgRadioGroup>
  <IdgSelect v-model:value="topic">
    <option value="question">question</option>
    <option value="bug">bug</option>
  </IdgSelect>
  <p>{{ agreed }}, {{ plan }}, {{ topic }}</p>
</template>
```

An element that has no model takes its state as a prop and reports it as an event, as below.

## Controlled, and only controlled

A prop is the truth: when an element changes a property of its own and the parent does not take what
the element reported, the wrapper writes the prop's value back as soon as the event has been handled.
Two cases that surprise:

- A dialog that the user closes (Escape, the backdrop, the close button) with `:open="true"` given
  is open again, unless the handler keeps the state in step.
- `:checked="false"` on a checkbox that the user checks is unchecked again. Use `v-model`, or update
  the state from `@idg-change`.

So give the state, and update it from the event. A dialog:

```vue
<script setup lang="ts">
import { ref } from "vue";
import { IdgButton, IdgDialog } from "@identgineer/vue";

const open = ref(false);
</script>

<template>
  <IdgButton @click="open = true">Delete</IdgButton>
  <IdgDialog heading="Delete it?" :open="open" @idg-close="open = false">
    This cannot be undone.
  </IdgDialog>
</template>
```

A parent that updates its state later than the event (a debounce, an async validation, a request)
undoes what the user typed, since the prop is the truth until the state changes: with
`:value="saved"` and a state written 300 ms after the keystroke, typing "abc" quickly gives back
"a" and then "b", and the keystrokes in between are lost. Keep a local state that the event updates
at once, and debounce the side effect, not the state:

```vue
<script setup lang="ts">
import { ref } from "vue";
import { IdgInput } from "@identgineer/vue";

const text = ref("");
let timer: ReturnType<typeof setTimeout> | undefined;

function save(value: string): void {
  clearTimeout(timer);
  timer = setTimeout(() => {
    console.log("save", value);
  }, 300);
}
</script>

<template>
  <IdgInput v-model="text" @idg-input="(event) => save(event.detail.value)" />
</template>
```

There is no uncontrolled form of a property: leave the prop out and the wrapper never writes it,
which leaves the element to itself (the example opens its dialog through a ref and `showModal()`).

## A ref, typed as the element

```vue
<script setup lang="ts">
import { ref } from "vue";
import { IdgButton, IdgDialog } from "@identgineer/vue";

const dialog = ref<InstanceType<typeof IdgDialog> | null>(null);

function show(): void {
  dialog.value?.$el.showModal();
}
</script>

<template>
  <IdgButton @click="show">Open</IdgButton>
  <IdgDialog ref="dialog" heading="A dialog">Hello</IdgDialog>
</template>
```

`dialog.value.$el` is an `HTMLIdgDialogElement`. It exists once the component has mounted.

## An element that script makes

`toast()` makes its `<idg-toast>` elements itself, so no wrapper names them. The package exports a
`toast` for that: it defines `idg-toast-region` and `idg-toast` (once) and then shows the toast, and
returns its handle. Call it from an event handler or a hook that runs in the browser (`onMounted`),
not while rendering or on a server. The types `ToastOptions`, `ToastHandle` and `ToastAction` are
exported too.

```vue
<script setup lang="ts">
import { IdgButton, IdgToastRegion, toast } from "@identgineer/vue";
</script>

<template>
  <IdgToastRegion position="bottom-end" />
  <IdgButton @click="toast({ title: 'Saved', variant: 'success' })">Save</IdgButton>
</template>
```

Like a wrapper, it names the elements it needs through their own entries, so a page that never calls
it does not bundle them.

## Only what you use

The package has one entry, `@identgineer/vue`, and `"sideEffects": false`. Each wrapper is in its
own module and defines its element, and the elements it uses, through the per-element entry of the
components (`@identgineer/components/custom-elements/idg-input`), when the wrapper's module is
loaded. A bundler that drops a wrapper you do not import therefore drops its element and that
element's styles with it. A test builds an app with Vite that imports one wrapper and holds the
bundle to that element and the ones it uses.

## Server rendering

Importing the package in Node does not throw, and nothing is defined there (there is no custom
element registry): a test imports it, and renders wrappers with `renderToString` of
`vue/server-renderer`, in Node.

What is supported on a server: rendering a wrapper to its tag, with its slots and the attributes it
passes on (`id`, `aria-*`, `data-*`, `slot`). What is not: the element's shadow DOM is not rendered
(no declarative shadow DOM), and properties, `class`, the model and listeners are applied in the
browser, so the server's markup holds none of them (not even `disabled` or `value`). Content that is
the element's own, such as its label or a placeholder, appears when the element is defined in the
browser. A page that must not flash unstyled should render those elements on the client only.

### Hydration

Hydrating the server's markup of wrappers raises no warning of Vue's, which is tested: in a browser
engine's DOM against a development build of Vue, with an element that adds a class and an attribute
to itself as soon as it is defined, as Stencil's do. It works because the wrapper writes `class` (and
every property) after it has mounted instead of rendering them, so that what the element added to
itself is neither a mismatch nor lost. After hydration the properties are the ones given. Until then
the element shows its defaults, since no property has been applied.

## Trusted Types

The wrappers set no markup from a string themselves. Vue does. Vue 3.5 creates a Trusted Types
policy called `vue` as it loads, and a page with `require-trusted-types-for 'script'` and
`trusted-types 'none'` (the policy of this repository's site) sees that reported as a violation.
The page still loads, but Vue cannot then set markup from a string, which it does for a run of 20
or more static elements in a template (it builds them from one string, with `innerHTML`) and for
`v-html`: under `'none'` the browser refuses it, the render throws and the content is missing.

So an app under such a policy needs the name added to it: `trusted-types vue`. Nothing else is
needed, and `examples/vue` is served with the site's policy and exactly that change (the string is
pinned in its tests, and a smoke test renders a list of 24 static elements under it, and shows it
refused under `'none'`). What allowing it costs: the `vue` policy passes every string through, so
`v-html` and every other markup Vue sets from a string is no longer held by Trusted Types; the app
must sanitise what it gives to `v-html`, or not use it. A test reads the installed Vue and holds
that description of its policy.

## Types

Every wrapper is a constructor type, the shape that `vue-tsc` and Volar read: `$props` (the element's
properties, its `on…` handlers, the model, and the attributes of any element), `$emit` (each event,
with the arguments its listener receives), `$slots` and `$el`. The props type of each is exported too
(`IdgInputProps`). Nothing in them is `any`, which the repository's tarball gate checks for every
wrapper: the component, its props, a property, an event's detail, its `$emit`, its `$slots`, its
`$el` and a model's type.

## How the wrappers are made

They are generated, and committed (`src/generated`): `pnpm --filter @identgineer/vue generate`
(also run by the package's build) reads which elements the components declare, and the names of
their properties and events, from `packages/components/src/components.d.ts`, which Stencil writes
and the repository commits, through the same reader as the React wrappers, so that the two cannot
disagree about what an element has. Types are not copied: every wrapper takes its props from
`JSX.<Element>` of `@identgineer/components`, so they cannot differ from the element's. A test fails
when a committed wrapper differs from what the declarations generate (a component added or removed,
a property or an event renamed), and CI's `git diff --exit-code` after the build catches a change
that was not committed.
