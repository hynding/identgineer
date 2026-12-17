// @vitest-environment happy-dom
import {
  ChangeDetectionStrategy,
  Component,
  provideZonelessChangeDetection,
  signal,
  ViewChild,
} from "@angular/core";
import { TestBed, type ComponentFixture } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  definitions,
  FakeDirective,
  initTestBed,
  resetWrites,
  templateHost,
  writes,
  type FakeElement,
} from "./test-support";

initTestBed();

beforeEach(() => {
  resetWrites();
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
});

afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
});

async function render<Host>(host: new () => Host): Promise<ComponentFixture<Host>> {
  const fixture = TestBed.createComponent(host);
  await fixture.whenStable();
  return fixture;
}

function required<Value>(value: Value | undefined): Value {
  if (value === undefined) throw new Error("the query found nothing");
  return value;
}

function fakeIn(fixture: ComponentFixture<unknown>, selector = "idg-fake"): FakeElement {
  const element = (fixture.nativeElement as HTMLElement).querySelector(selector);
  if (element === null) throw new Error(`no ${selector}`);
  return element as unknown as FakeElement;
}

describe("a directive", () => {
  it("defines its element when it is made, and writes through the element's own properties", async () => {
    const Host = templateHost(`<idg-fake label="Name"></idg-fake>`, [FakeDirective]);
    const before = definitions();
    const fixture = await render(Host);
    expect(definitions()).toBe(before + 1);
    // The write went through the element's own accessor, not a plain property of an HTMLElement.
    expect(writes).toEqual(["label=Name"]);
    expect(Object.hasOwn(fakeIn(fixture), "label")).toBe(false);
  });

  // The first element of a tag is made before its directive defines the tag. Out of the document then
  // (content projected into a conditional <ng-content>, a component created and checked before it
  // is attached), the browser does not upgrade it on definition, and the inputs written to it would
  // be own properties that the element's class fields overwrite when it upgrades later: an input
  // with a default would be lost. So the directive upgrades its element as soon as it is defined.
  it("upgrades its element right after defining it, before writing an input to it", async () => {
    const before = definitions();
    const upgrade = vi.spyOn(customElements, "upgrade").mockImplementation((root: Node) => {
      // Upgrading before the definition would leave the element as it was.
      writes.push(
        `upgrade ${(root as Element).localName} after ${String(definitions() - before)} definition`,
      );
    });
    const Host = templateHost(`<idg-fake label="Name"></idg-fake>`, [FakeDirective]);
    const fixture = await render(Host);
    expect(upgrade).toHaveBeenCalledExactlyOnceWith(fakeIn(fixture));
    expect(writes).toEqual(["upgrade idg-fake after 1 definition", "label=Name"]);
  });

  it("is what matches the element: no schema is needed, and Angular reports nothing unknown", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const Host = templateHost(`<idg-fake [label]="'x'" (idgChange)="(0)"></idg-fake>`, [
      FakeDirective,
    ]);
    await render(Host);
    expect(error).not.toHaveBeenCalled();
  });

  it("gives the element, typed as itself", async () => {
    @Component({
      selector: "test-host",
      imports: [FakeDirective],
      template: `<idg-fake></idg-fake>`,
    })
    class Host {
      // A query decorator: JIT, which these tests compile with, does not see signal queries.
      @ViewChild(FakeDirective) fake?: FakeDirective;
    }
    const fixture = await render(Host);
    expect(required(fixture.componentInstance.fake).element).toBe(fakeIn(fixture));
  });
});

describe("properties", () => {
  it("are set as properties: a boolean false is false, not the attribute 'false'", async () => {
    const Host = templateHost(`<idg-fake [disabled]="false" [checked]="false"></idg-fake>`, [
      FakeDirective,
    ]);
    const element = fakeIn(await render(Host));
    expect(element.disabled).toBe(false);
    expect(element.checked).toBe(false);
    expect(element.hasAttribute("disabled")).toBe(false);
    expect(writes).toEqual(["disabled=false", "checked=false"]);
  });

  it("keep a string property a string: spellcheck='false' is the text, not a boolean", async () => {
    const Host = templateHost(`<idg-fake spellcheck="false"></idg-fake>`, [FakeDirective]);
    expect(fakeIn(await render(Host)).spellcheck).toBe("false");
  });

  it("take an object as itself", async () => {
    const items = ["a", "b"];
    @Component({
      selector: "test-host",
      imports: [FakeDirective],
      template: `<idg-fake [items]="items"></idg-fake>`,
    })
    class Host {
      readonly items = items;
    }
    expect(fakeIn(await render(Host)).items).toBe(items);
  });

  it("read a bare boolean attribute as true, as a template writes `<idg-fake disabled>`", async () => {
    const Host = templateHost(`<idg-fake disabled label=""></idg-fake>`, [FakeDirective]);
    const element = fakeIn(await render(Host));
    expect(element.disabled).toBe(true);
    // Only a boolean property reads the empty text as true.
    expect(element.label).toBe("");
  });

  it("are left alone when no input is given: a boolean that is absent is not written as false", async () => {
    const Host = templateHost(`<idg-fake />`, [FakeDirective]);
    await render(Host);
    expect(writes).toEqual([]);
  });

  it("are written when the binding changes, and only then", async () => {
    @Component({
      selector: "test-host",
      imports: [FakeDirective],
      template: `<idg-fake [label]="label()" [size]="'lg'"></idg-fake>`,
    })
    class Host {
      readonly label = signal("a");
    }
    const fixture = await render(Host);
    fixture.componentInstance.label.set("b");
    await fixture.whenStable();
    expect(writes).toEqual(["label=a", "size=lg", "label=b"]);
  });

  it("put the element's own value back when a binding becomes undefined", async () => {
    @Component({
      selector: "test-host",
      imports: [FakeDirective],
      template: `<idg-fake [size]="size()"></idg-fake>`,
    })
    class Host {
      readonly size = signal<string | undefined>("lg");
    }
    const fixture = await render(Host);
    expect(fakeIn(fixture).size).toBe("lg");
    fixture.componentInstance.size.set(undefined);
    await fixture.whenStable();
    expect(fakeIn(fixture).size).toBe("md");
    expect(writes).toEqual(["size=lg", "size=md"]);
  });

  it("follow a signal in an OnPush host with no zone", async () => {
    @Component({
      selector: "test-host",
      imports: [FakeDirective],
      changeDetection: ChangeDetectionStrategy.OnPush,
      template: `<idg-fake [value]="value()"></idg-fake>`,
    })
    class Host {
      readonly value = signal("one");
    }
    const fixture = await render(Host);
    fixture.componentInstance.value.set("two");
    await fixture.whenStable();
    expect(fakeIn(fixture).value).toBe("two");
  });
});

describe("attributes that the element owns (form, and a button's name)", () => {
  it("are set as attributes, never as the read-only property", async () => {
    const Host = templateHost(`<idg-fake [form]="'contact'"></idg-fake>`, [FakeDirective]);
    const element = fakeIn(await render(Host));
    expect(element.getAttribute("form")).toBe("contact");
    expect(writes).toEqual([]);
  });

  it("are removed when the binding becomes undefined", async () => {
    @Component({
      selector: "test-host",
      imports: [FakeDirective],
      template: `<idg-fake [form]="form()"></idg-fake>`,
    })
    class Host {
      readonly form = signal<string | undefined>("contact");
    }
    const fixture = await render(Host);
    fixture.componentInstance.form.set(undefined);
    await fixture.whenStable();
    expect(fakeIn(fixture).hasAttribute("form")).toBe(false);
  });
});

describe("events", () => {
  it("reach a template's handler once each, typed by the output, in an OnPush host with no zone", async () => {
    @Component({
      selector: "test-host",
      imports: [FakeDirective],
      changeDetection: ChangeDetectionStrategy.OnPush,
      template: `<idg-fake (idgChange)="heard.set(heard() + $event.detail.value)"></idg-fake>
        <p>{{ heard() }}</p>`,
    })
    class Host {
      readonly heard = signal("");
    }
    const fixture = await render(Host);
    fakeIn(fixture).dispatchEvent(new CustomEvent("idgChange", { detail: { value: "a" } }));
    await fixture.whenStable();
    expect(fixture.componentInstance.heard()).toBe("a");
    expect((fixture.nativeElement as HTMLElement).querySelector("p")?.textContent).toBe("a");
  });

  it("are not emitted by the outputs: Angular listens on the element itself, and an emit would be a second call", async () => {
    @Component({
      selector: "test-host",
      imports: [FakeDirective],
      template: `<idg-fake></idg-fake>`,
    })
    class Host {
      // A query decorator: JIT, which these tests compile with, does not see signal queries.
      @ViewChild(FakeDirective) fake?: FakeDirective;
    }
    const fixture = await render(Host);
    const heard = vi.fn();
    required(fixture.componentInstance.fake).idgChange.subscribe(heard);
    fakeIn(fixture).dispatchEvent(new CustomEvent("idgChange", { detail: { value: "a" } }));
    expect(heard).not.toHaveBeenCalled();
  });
});
