import { describe, expect, it } from "vitest";
import { SNIPPET_WRITERS } from "./index.ts";
import { BUTTON, DIALOG, INPUT, stateOf, CATALOGUE } from "./fixtures.ts";

describe("the snippets of a button that is a link", () => {
  const state = stateOf(
    "idg-button",
    { variant: "danger", href: "/pricing?plan=pro&seats=3" },
    "Buy",
  );
  it("html", () => {
    expect(SNIPPET_WRITERS.html(state, BUTTON, CATALOGUE).code).toMatchInlineSnapshot(`
      "<idg-button
        variant="danger"
        href="/pricing?plan=pro&amp;seats=3"
      >Buy</idg-button>"
    `);
  });
  it("react", () => {
    expect(SNIPPET_WRITERS.react(state, BUTTON, CATALOGUE).code).toMatchInlineSnapshot(
      `"<idg-button variant="danger" href={"/pricing?plan=pro&seats=3"}>Buy</idg-button>"`,
    );
  });
  it("vue", () => {
    expect(SNIPPET_WRITERS.vue(state, BUTTON, CATALOGUE).code).toMatchInlineSnapshot(`
      "<template>
        <idg-button
          variant="danger"
          href="/pricing?plan=pro&amp;seats=3"
        >Buy</idg-button>
      </template>"
    `);
  });
  it("angular", () => {
    expect(SNIPPET_WRITERS.angular(state, BUTTON, CATALOGUE).code).toMatchInlineSnapshot(`
      "<!-- example.component.html -->
      <idg-button
        variant="danger"
        [attr.href]="'/pricing?plan=pro&amp;seats=3'"
      >Buy</idg-button>

      // example.component.ts
      import { CUSTOM_ELEMENTS_SCHEMA, Component } from "@angular/core";

      @Component({
        selector: "app-example",
        standalone: true,
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
        templateUrl: "./example.component.html",
      })
      export class ExampleComponent {}"
    `);
  });
});

describe("the snippets of an input with many properties and events", () => {
  const state = stateOf("idg-input", {
    label: "Email",
    type: "email",
    placeholder: "you@example.com",
    maxlength: 80,
    required: true,
    readonly: false,
  });
  it("html", () => {
    expect(SNIPPET_WRITERS.html(state, INPUT, CATALOGUE).code).toMatchInlineSnapshot(`
      "<idg-input
        label="Email"
        type="email"
        placeholder="you@example.com"
        maxlength="80"
        required
      ></idg-input>

      <script>
        const element = document.querySelector("idg-input");
        element.addEventListener("idgInput", (event) => {
          console.log(event.detail); // ValueDetail
        });
        element.addEventListener("idgChange", (event) => {
          console.log(event.detail); // ValueDetail
        });
      </script>"
    `);
  });
  it("react", () => {
    expect(SNIPPET_WRITERS.react(state, INPUT, CATALOGUE).code).toMatchInlineSnapshot(`
      "function Example() {
        const handleIdgInput = (event) => {
          console.log(event.detail); // ValueDetail
        };

        const handleIdgChange = (event) => {
          console.log(event.detail); // ValueDetail
        };

        return (
          <idg-input
            label="Email"
            type="email"
            placeholder="you@example.com"
            maxlength={80}
            required
            onidgInput={handleIdgInput}
            onidgChange={handleIdgChange}
          />
        );
      }"
    `);
  });
  it("vue", () => {
    expect(SNIPPET_WRITERS.vue(state, INPUT, CATALOGUE).code).toMatchInlineSnapshot(`
      "<script setup>
      function onIdgInput(event) {
        console.log(event.detail); // ValueDetail
      }

      function onIdgChange(event) {
        console.log(event.detail); // ValueDetail
      }
      </script>

      <template>
        <idg-input
          label="Email"
          type="email"
          placeholder="you@example.com"
          :maxlength="80"
          :required="true"
          @idgInput="onIdgInput"
          @idgChange="onIdgChange"
        />
      </template>"
    `);
  });
  it("angular", () => {
    expect(SNIPPET_WRITERS.angular(state, INPUT, CATALOGUE).code).toMatchInlineSnapshot(`
      "<!-- example.component.html -->
      <idg-input
        label="Email"
        type="email"
        placeholder="you@example.com"
        [maxlength]="80"
        [required]="true"
        (idgInput)="onIdgInput($event)"
        (idgChange)="onIdgChange($event)"
      ></idg-input>

      // example.component.ts
      import { CUSTOM_ELEMENTS_SCHEMA, Component } from "@angular/core";

      @Component({
        selector: "app-example",
        standalone: true,
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
        templateUrl: "./example.component.html",
      })
      export class ExampleComponent {
        onIdgInput(event: Event): void {
          console.log((event as CustomEvent).detail); // ValueDetail
        }

        onIdgChange(event: Event): void {
          console.log((event as CustomEvent).detail); // ValueDetail
        }
      }"
    `);
  });
});

describe("the snippets of a dialog whose booleans are on by default", () => {
  const state = stateOf("idg-dialog", { open: true, modal: false, dismissible: true }, "Hello");
  it("html", () => {
    expect(SNIPPET_WRITERS.html(state, DIALOG, CATALOGUE).code).toMatchInlineSnapshot(`
      "<idg-dialog open modal="false">Hello</idg-dialog>

      <script>
        const element = document.querySelector("idg-dialog");
        element.addEventListener("idgClose", (event) => {
          console.log(event.detail); // DialogCloseDetail
        });
        element.addEventListener("idgCancel", (event) => {
          console.log(event);
        });
      </script>"
    `);
  });
  it("react", () => {
    expect(SNIPPET_WRITERS.react(state, DIALOG, CATALOGUE).code).toMatchInlineSnapshot(`
      "function Example() {
        const handleIdgClose = (event) => {
          console.log(event.detail); // DialogCloseDetail
        };

        const handleIdgCancel = (event) => {
          console.log(event);
        };

        return (
          <idg-dialog
            open
            modal="false"
            onidgClose={handleIdgClose}
            onidgCancel={handleIdgCancel}
          >Hello</idg-dialog>
        );
      }"
    `);
  });
  it("vue", () => {
    expect(SNIPPET_WRITERS.vue(state, DIALOG, CATALOGUE).code).toMatchInlineSnapshot(`
      "<script setup>
      function onIdgClose(event) {
        console.log(event.detail); // DialogCloseDetail
      }

      function onIdgCancel(event) {
        console.log(event);
      }
      </script>

      <template>
        <idg-dialog
          :open="true"
          modal="false"
          @idgClose="onIdgClose"
          @idgCancel="onIdgCancel"
        >Hello</idg-dialog>
      </template>"
    `);
  });
  it("angular", () => {
    expect(SNIPPET_WRITERS.angular(state, DIALOG, CATALOGUE).code).toMatchInlineSnapshot(`
      "<!-- example.component.html -->
      <idg-dialog
        [open]="true"
        modal="false"
        (idgClose)="onIdgClose($event)"
        (idgCancel)="onIdgCancel($event)"
      >Hello</idg-dialog>

      // example.component.ts
      import { CUSTOM_ELEMENTS_SCHEMA, Component } from "@angular/core";

      @Component({
        selector: "app-example",
        standalone: true,
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
        templateUrl: "./example.component.html",
      })
      export class ExampleComponent {
        onIdgClose(event: Event): void {
          console.log((event as CustomEvent).detail); // DialogCloseDetail
        }

        onIdgCancel(event: Event): void {
          console.log(event);
        }
      }"
    `);
  });
});

describe("the snippets of an element with nothing set", () => {
  it("is the bare element in each framework", () => {
    const state = stateOf("idg-button");
    expect(SNIPPET_WRITERS.html(state, BUTTON, CATALOGUE).code).toBe("<idg-button></idg-button>");
    expect(SNIPPET_WRITERS.react(state, BUTTON, CATALOGUE).code).toBe("<idg-button />");
    expect(SNIPPET_WRITERS.vue(state, BUTTON, CATALOGUE).code).toBe(
      "<template>\n  <idg-button />\n</template>",
    );
    expect(SNIPPET_WRITERS.angular(state, BUTTON, CATALOGUE).code).toContain(
      "<!-- example.component.html -->\n<idg-button></idg-button>\n",
    );
  });

  it("leaves out a property set to its default", () => {
    const state = stateOf("idg-button", { variant: "primary", disabled: false });
    expect(SNIPPET_WRITERS.html(state, BUTTON, CATALOGUE).code).toBe("<idg-button></idg-button>");
  });
});

describe("the notes under a snippet", () => {
  const plain = stateOf("idg-button");
  const listening = stateOf("idg-input");

  it("say nothing for HTML, which has no framework to depend on", () => {
    expect(SNIPPET_WRITERS.html(listening, INPUT, CATALOGUE).notes).toEqual([]);
  });

  it("give React's version dependence for props, and for events where the element has some", () => {
    expect(SNIPPET_WRITERS.react(plain, BUTTON, CATALOGUE).notes).toMatchInlineSnapshot(`
      [
        "React 19 sets a prop as a property where the element has one of that name and as an attribute otherwise; React 18 and earlier set attributes only. Attribute names such as full-width work in both.",
      ]
    `);
    expect(SNIPPET_WRITERS.react(listening, INPUT, CATALOGUE).notes).toMatchInlineSnapshot(`
      [
        "React 19 sets a prop as a property where the element has one of that name and as an attribute otherwise; React 18 and earlier set attributes only. Attribute names such as full-width work in both.",
        "React 19 listens for a custom element's event through the prop \`on\` plus its name (onidgChange). React 18 and earlier do not: add the listener with a ref and addEventListener.",
      ]
    `);
  });

  it("give Vue's compiler option, and its event naming where the element has events", () => {
    expect(SNIPPET_WRITERS.vue(plain, BUTTON, CATALOGUE).notes).toMatchInlineSnapshot(`
      [
        "Tell the compiler the tags are custom elements, or Vue looks for components of that name: in the compiler options, set isCustomElement to (tag) => tag.startsWith("idg-").",
        "A binding sets a property where the element has one of that name and an attribute otherwise: the kebab-case names here are attributes, which the element reads, and work before it is defined.",
      ]
    `);
    expect(SNIPPET_WRITERS.vue(listening, INPUT, CATALOGUE).notes).toMatchInlineSnapshot(`
      [
        "Tell the compiler the tags are custom elements, or Vue looks for components of that name: in the compiler options, set isCustomElement to (tag) => tag.startsWith("idg-").",
        "A binding sets a property where the element has one of that name and an attribute otherwise: the kebab-case names here are attributes, which the element reads, and work before it is defined.",
        "With isCustomElement set, Vue keeps the case of a custom element's event name, so @idgChange listens for idgChange. If your Vue version does not, add the listener with a ref and addEventListener.",
      ]
    `);
  });

  it("give Angular's schema, and its event syntax where the element has events", () => {
    expect(SNIPPET_WRITERS.angular(plain, BUTTON, CATALOGUE).notes).toMatchInlineSnapshot(`
      [
        "Angular rejects an element it does not know, and the bindings on it: CUSTOM_ELEMENTS_SCHEMA in the component (or its module) allows the idg- elements.",
        "[name] binds the element's property, by its camelCase name; text is written as an attribute, which the element reads too, and so is a flag or number whose name Angular maps to another property ([readonly] would set readOnly, which the element does not have).",
        "standalone: true needs Angular 14 or later and is the default from 19, where it may be left out. In a module, list the schema in that module's schemas.",
      ]
    `);
    expect(SNIPPET_WRITERS.angular(listening, INPUT, CATALOGUE).notes).toMatchInlineSnapshot(`
      [
        "Angular rejects an element it does not know, and the bindings on it: CUSTOM_ELEMENTS_SCHEMA in the component (or its module) allows the idg- elements.",
        "[name] binds the element's property, by its camelCase name; text is written as an attribute, which the element reads too, and so is a flag or number whose name Angular maps to another property ([readonly] would set readOnly, which the element does not have).",
        "standalone: true needs Angular 14 or later and is the default from 19, where it may be left out. In a module, list the schema in that module's schemas.",
        "(idgChange) listens for exactly that event name, and $event is the CustomEvent.",
      ]
    `);
  });
});
