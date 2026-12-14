# @identgineer/angular

Angular directives for the `idg-` web components of
[`@identgineer/components`](https://github.com/hynding/identgineer/blob/main/packages/components/README.md):
one typed standalone directive for each of the 62 elements, and forms support for the eight controls
that have a value in a secondary entry. A directive is the element and nothing more: it adds no
markup, no state and no style, and every `--idg-*` token, theme, design, layout and UX mode of
[`@identgineer/tokens`](https://github.com/hynding/identgineer/blob/main/packages/tokens/README.md)
applies to it as to the bare element.

`@identgineer` is a placeholder scope and nothing is published yet (see the
[packages guide](https://github.com/hynding/identgineer/blob/main/docs/PACKAGES.md)); install the
packed tarballs, as the example app does.

## Use it

```ts
import { ChangeDetectionStrategy, Component, signal } from "@angular/core";
import { IdgButton, IdgInput } from "@identgineer/angular";

@Component({
  selector: "app-greeting",
  imports: [IdgButton, IdgInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <idg-input
      accessibleLabel="Name"
      spellcheck="false"
      [value]="name()"
      (idgInput)="name.set($event.detail.value)"
    />
    <idg-button variant="primary" [disabled]="name() === ''">Save</idg-button>
  `,
})
export class Greeting {
  readonly name = signal("");
}
```

Import the directives of the elements a component uses, in its `imports`, and write the elements'
own tags. No `CUSTOM_ELEMENTS_SCHEMA` is needed: each tag is the selector of its directive, so the
compiler knows the element, and with `strictTemplates` it checks every input and event of it. A tag
whose directive is not imported is an unknown element, as for any component.

## Peer dependencies

`@angular/core`, `^22.1.1`, and `@angular/forms`, `^22.1.1`, which is optional: only the forms entry
uses it. The floor is 22.1.1 because every earlier Angular 22 carries an advisory: high ones in
`@angular/core`, `@angular/common` and `@angular/compiler` before 22.0.2, then GHSA-hh8m-fm6v-7cvg (a
sanitisation bypass through a directive's host bindings, in `@angular/core` and `@angular/compiler`)
before 22.1.0 and GHSA-p297-fm68-3q8c (an information leak in `@angular/common`'s HTTP transfer
cache) before 22.1.1; 22.1.1 audits clean at every level. Every release of
Angular 20 and 21 is installed with a toolchain (`@angular/cli`) that fails `pnpm audit
--audit-level=high`, the level the examples are held to, with no fix released for it. The range is
tested at its floor and at the newest version tried: the example app is built, type-checked with
`strictTemplates` and driven in a browser against Angular 22.1.1 and 22.3.3 (CI runs the two side by
side), and the unit tests of the directives run against 22.3.3. Angular 22 itself needs Node
22.22.3 or newer and TypeScript 6.0. The components need a browser with custom elements and shadow
DOM.

The package is in the Angular package format, compiled in partial mode, so that any Angular in the
range links it when the app is built: the directives are not tied to the version they were compiled
with.

`@identgineer/components` is a dependency of the directives, not a peer, at the exact version they
were generated from (written `0.0.0` in the tarball). Install the directives and you have the
elements. Do not install a second, different copy of `@identgineer/components` beside them: both
would carry the `idg-` elements, and the copy that defines a tag first keeps it, with no error, so
the element would come from one version and its directive's types from the other. If your app uses
the components directly as well, keep it at the version the directives ask for.

## What a directive does

- **Inputs are set as properties, never as attributes.** A boolean, an object or a function arrives
  as itself, and `[disabled]="false"` is `false`: the attribute `disabled="false"` would read as
  true. The two text controls keep their string properties: `<idg-input spellcheck="false">` turns
  spell checking off, and `[spellcheck]="false"` is a type error. `form`, and the `name` of the
  button, are the exception: the element has no property for them that would do the same (`el.form`
  is the form the element is in), so they are set as attributes. A bare attribute is `true` for a
  boolean input (`<idg-button disabled>`). An input that becomes `undefined` puts back the value the
  element had before the directive first wrote it. Inputs that are not bound are not written.
- **The element is defined, and upgraded, when its directive is made.** The first element of a tag
  is made before its directive defines the tag, and an element out of the document then (content
  projected into a conditional `<ng-content>`, or a component created and checked before it is
  attached) is not upgraded by the definition. The directive upgrades it at once, before it writes an
  input, so that the element's own defaults (a progress's `max` of 100) do not overwrite what was
  written when it upgrades later. The example's smoke test covers both cases.
- **Events are outputs, typed.** `(idgChange)="changed($event)"` receives the `CustomEvent`, with
  its `detail` and `target` typed by the element, as `JSX.IdgInput` of the components declares them.
  The outputs are there for their types: Angular listens for the event on the element, as it does
  for any event it binds, and the output itself never emits (an output that did would call the
  handler twice). So, as for any DOM event in Angular, an event of the same name that bubbles from
  an element inside it reaches the handler too: a nested input's `idgChange` reaches the
  `(idgChange)` of the tabs around it. Where that can happen, compare `$event.target` with the
  element.
- **The element, typed as itself.** The directive, as a query finds it (`viewChild(IdgDialog)`),
  has an `element` field typed `HTMLIdgDialogElement`, so its methods (`showModal()`) are typed. A
  plain template reference, `#dialog`, is the element too, but the compiler types it as
  `HTMLElement`. The two text controls are not assignable to `HTMLElement` for the compiler (their `spellcheck` and
  `autocapitalize` are strings).
- **Zones or none, and OnPush.** The directives work in a zoneless app and in a zone app, and under
  OnPush with signals. They write to the element outside Angular's zone, so that the element's own
  re-render does not make a zone app check the whole page again; the handlers you bind run where
  Angular runs any event handler.
- **Attributes the element does not own** (`id`, `aria-*`, `data-*`, `class`, `style`, `slot`) are
  Angular's own: write them as on any element. Slots are the element's: put `slot="end"` on what you
  place in a named slot.

## Forms

`@identgineer/angular/forms` holds one directive, `IdgValueAccessor`: a `ControlValueAccessor` for
the eight elements that have a value, and no other. Import it beside `FormsModule` or
`ReactiveFormsModule`, and beside the element's own directive, which defines the element and which
the accessor writes through. An app that does not use Angular's forms does not import the entry, and
does not need `@angular/forms`.

```ts
import { Component, signal } from "@angular/core";
import { FormControl, FormsModule, ReactiveFormsModule } from "@angular/forms";
import { IdgCheckbox, IdgInput } from "@identgineer/angular";
import { IdgValueAccessor } from "@identgineer/angular/forms";

@Component({
  selector: "app-signup",
  imports: [FormsModule, ReactiveFormsModule, IdgCheckbox, IdgInput, IdgValueAccessor],
  template: `
    <idg-input accessibleLabel="Email" [(ngModel)]="email" />
    <idg-checkbox [formControl]="agree">I agree</idg-checkbox>
  `,
})
export class Signup {
  readonly email = signal("");
  readonly agree = new FormControl(false, { nonNullable: true });
}
```

Each element pairs one property with the one event that reports the user's change of it, and the
pair is a reviewed table of the generator, checked against the components' declarations (a rename
fails the build of the directives, not your page). Eight elements have a model:

| Element                 | Value is  | Updated by  |
| ----------------------- | --------- | ----------- |
| `<idg-checkbox>`        | `checked` | `idgChange` |
| `<idg-input>`           | `value`   | `idgInput`  |
| `<idg-property-picker>` | `value`   | `idgChange` |
| `<idg-radio-group>`     | `value`   | `idgChange` |
| `<idg-select>`          | `value`   | `idgChange` |
| `<idg-switch>`          | `checked` | `idgChange` |
| `<idg-tabs>`            | `value`   | `idgChange` |
| `<idg-textarea>`        | `value`   | `idgInput`  |

The accessor applies to an element of the table with `ngModel`, `formControl` or `formControlName`.
It takes only the element's own event: the same event bubbling from an element inside it (a nested
input inside the tabs) is not a change of the control. A text control updates on every keystroke
(`idgInput`), not on its commit (`idgChange`). The control is
marked touched when the focus leaves the element, and not while it moves inside it. Disabling the
control (`control.disable()`) sets the element's `disabled`;
`<idg-tabs>` has no `disabled`, and is left as it is. Resetting writes the empty text, or unchecked.
Without the element's own directive among the imports, the accessor refuses to start, with an
error that says so.

## An element that script makes

`toast()` makes its `<idg-toast>` elements itself, so no directive names them. The package exports a
`toast` for that: it defines `idg-toast-region` and `idg-toast` (once) and then shows the toast, and
returns its handle. Call it from an event handler or from `afterNextRender`, which run in the
browser, not on a server. The types `ToastOptions`, `ToastHandle` and `ToastAction` are exported too.

```ts
import { Component } from "@angular/core";
import { IdgButton, IdgToastRegion, toast } from "@identgineer/angular";

@Component({
  selector: "app-save",
  imports: [IdgButton, IdgToastRegion],
  template: `
    <idg-toast-region position="bottom-end" />
    <idg-button (click)="save()">Save</idg-button>
  `,
})
export class Save {
  save(): void {
    toast({ title: "Saved", variant: "success" });
  }
}
```

## Only what you use

Each directive is an entry of its own (`@identgineer/angular/idg-input`), and so are `toast`
(`@identgineer/angular/toast`) and the forms entry; `@identgineer/angular` only re-exports them, and
the package has `"sideEffects": false`. Importing from either is the same. A directive defines its
element, and the elements it uses, through the per-element entry of the components
(`@identgineer/components/custom-elements/idg-input`), whose modules have side effects: in one
flattened entry, as the Angular package format makes of an entry, every element would stay in every
app. As entries of their own, an app built with the Angular CLI that does not import a directive does
not bundle it, nor its element and that element's styles. The example app's build is checked for it:
the elements it uses are in its bundle, and elements it never imports are not.

An app's `ng build` prints a warning that the glob pattern `import("./**/*.entry.js*")` did not match
any files (`[empty-glob]`), pointing at `@stencil/core/internal/client/index.js`, the runtime of
Stencil that every element module imports. It is harmless. The import belongs to Stencil's lazy loader,
which loads an element's code from a `.entry.js` file when the element is first used; the elements
here are defined whole by the per-element entries, so the build keeps the loader but it never runs.
The example app's test checks that no `.entry.js` file is built or asked for. The wrapper cannot
remove it: the import is in the components' runtime, not in the directives.

## Server rendering

Importing the package in Node does not throw once Angular can compile it: as for every library in
the Angular package format, that is when the app's build has linked it (the Angular CLI's server
build does) or when `@angular/compiler` has been imported first (a peer of `@angular/core`, so it is
installed). Nothing is defined or written there, as there is no custom element registry: a test
renders a directive with `renderApplication` of `@angular/platform-server`, in Node.

What is supported on a server: rendering an element to its tag, with its content and the attributes
Angular writes (`id`, `aria-*`, `data-*`, `slot`, `class`). What is not: the element's shadow DOM is
not rendered (no declarative shadow DOM), and the inputs are written in the browser, so the server's
markup holds none of them (not even `disabled` or `value`). Hydration of that markup
(`provideClientHydration`) is not tested here and not claimed.

## Trusted Types

The directives set no markup from a string, and create no Trusted Types policy. Angular creates its
policies when it first needs one, not as it loads, and an app compiled ahead of time that binds no
markup creates none: `examples/angular` is served with the site's policy unchanged,
`require-trusted-types-for 'script'` and `trusted-types 'none'`, and a smoke test shows no
violation under it, and an `[innerHTML]` binding refused under it. The installed Angular has three
names (a test reads them, and what each does, from the installed packages):

- `angular`: made by the core when it sets markup it has sanitised, for an `[innerHTML]` binding of a
  string. Allowing it lets those bindings work; what they insert is what Angular's sanitiser keeps.
- `angular#unsafe-bypass`: made for a value given to `DomSanitizer.bypassSecurityTrustHtml` (and the
  other `bypassSecurityTrust…`). It passes every string through, so allowing it hands Trusted Types'
  protection to whatever code calls those methods.
- `angular#unsafe-jit`: made by the compiler when it compiles a template in the browser. An app built
  ahead of time never makes it; do not allow it in production.

## Types

Each directive has its inputs typed as the element's properties, from `JSX.<Element>` of
`@identgineer/components` (a boolean input also takes `""`, the value of a bare attribute), its
outputs typed as the element's events, and an `element` field typed as the element. The types
`BooleanInput`, `ElementEvent` and `WrappedElement` are exported, and `ELEMENT_WRAPPER`, the token
through which the forms entry finds an element's directive (all four from
`@identgineer/angular/element-wrapper`, which the directives share, and from the main entry). The
`ElementWrapper` class there is what every directive is made of, and not meant to be used directly. Nothing in them is `any`, which the
repository's tarball gate checks for every directive, and its templates are checked with
`strictTemplates` against the packed package.

## How the directives are made

They are generated, and committed (`src/generated`): `pnpm --filter @identgineer/angular generate`
(also run by the package's build) reads which elements the components declare, and the names of
their properties and events, from `packages/components/src/components.d.ts`, which Stencil writes
and the repository commits, through the same reader as the React and Vue wrappers, so that they
cannot disagree about what an element has. The table of models is the one the Vue wrappers use. A
test fails when a committed directive differs from what the declarations generate, and CI's
`git diff --exit-code` after the build catches a change that was not committed.
