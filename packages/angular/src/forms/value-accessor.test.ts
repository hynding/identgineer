// @vitest-environment happy-dom
import {
  ChangeDetectionStrategy,
  Component,
  provideZonelessChangeDetection,
  signal,
} from "@angular/core";
import { TestBed, type ComponentFixture } from "@angular/core/testing";
import { FormControl, FormsModule, ReactiveFormsModule, TouchedChangeEvent } from "@angular/forms";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeDirective,
  initTestBed,
  resetWrites,
  templateHost,
  writes,
  type FakeElement,
} from "../test-support.ts";
import { IdgValueAccessor } from "./value-accessor.ts";

// Fakes under the tags of real controls, which the accessor's selector and table name: a text
// control (value, from idgInput), a checkbox (checked, from idgChange) and tabs (value, from
// idgChange, and no disabled property).
const Input = fakeDirective("idg-input");
const Checkbox = fakeDirective("idg-checkbox");
const Tabs = fakeDirective("idg-tabs");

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

function elementIn(fixture: ComponentFixture<unknown>, selector: string): FakeElement {
  const element = (fixture.nativeElement as HTMLElement).querySelector(selector);
  if (element === null) throw new Error(`no ${selector}`);
  return element as unknown as FakeElement;
}

function report(element: FakeElement, event: string, detail: object): void {
  element.dispatchEvent(new CustomEvent(event, { detail, bubbles: true }));
}

function textOf(fixture: ComponentFixture<unknown>, selector: string): string | null | undefined {
  return (fixture.nativeElement as HTMLElement).querySelector(selector)?.textContent;
}

describe("ngModel", () => {
  @Component({
    selector: "test-host",
    imports: [FormsModule, Input, IdgValueAccessor],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `<idg-input [(ngModel)]="name"></idg-input>
      <p>{{ name() }}</p>`,
  })
  class Host {
    readonly name = signal("Ada");
  }

  it("writes the model into the element's property, and takes what the element reports at each keystroke", async () => {
    const fixture = await render(Host);
    const input = elementIn(fixture, "idg-input");
    expect(input.value).toBe("Ada");
    report(input, "idgInput", { value: "Grace" });
    await fixture.whenStable();
    expect(fixture.componentInstance.name()).toBe("Grace");
    expect(textOf(fixture, "p")).toBe("Grace");
    fixture.componentInstance.name.set("Edsger");
    await fixture.whenStable();
    expect(input.value).toBe("Edsger");
  });

  it("does not take a text control's commit, which is not a keystroke", async () => {
    const fixture = await render(Host);
    report(elementIn(fixture, "idg-input"), "idgChange", { value: "Grace" });
    await fixture.whenStable();
    expect(fixture.componentInstance.name()).toBe("Ada");
  });

  it("ignores the event of an element inside the control, which bubbles up to it", async () => {
    const fixture = await render(Host);
    const inner = document.createElement("span");
    elementIn(fixture, "idg-input").append(inner);
    inner.dispatchEvent(new CustomEvent("idgInput", { detail: { value: "x" }, bubbles: true }));
    await fixture.whenStable();
    expect(fixture.componentInstance.name()).toBe("Ada");
  });
});

describe("a reactive control", () => {
  @Component({
    selector: "test-host",
    imports: [ReactiveFormsModule, Checkbox, Tabs, IdgValueAccessor],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `<idg-checkbox [formControl]="agreed"><span id="label">I agree</span></idg-checkbox>
      <idg-tabs [formControl]="tab"></idg-tabs>
      <p id="agreed">{{ agreedText }}</p>
      <p id="touched">{{ touchedText }}</p>`,
  })
  class Host {
    readonly agreed = new FormControl(false, { nonNullable: true });
    readonly tab = new FormControl("first");
    // Plain fields that a subscription writes, which no signal of the host tracks.
    agreedText = "";
    touchedText = "";

    constructor() {
      this.agreed.valueChanges.subscribe((value) => {
        this.agreedText = String(value);
      });
      this.agreed.events.subscribe((event) => {
        if (event instanceof TouchedChangeEvent) this.touchedText = String(event.touched);
      });
    }
  }

  it("is two-way on the property the model pairs, and the page follows with no zone", async () => {
    const fixture = await render(Host);
    const checkbox = elementIn(fixture, "idg-checkbox");
    expect(checkbox.checked).toBe(false);
    fixture.componentInstance.agreed.setValue(true);
    expect(checkbox.checked).toBe(true);
    report(checkbox, "idgChange", { checked: false });
    await fixture.whenStable();
    expect(fixture.componentInstance.agreed.value).toBe(false);
    expect(textOf(fixture, "#agreed")).toBe("false");
    expect(elementIn(fixture, "idg-tabs").value).toBe("first");
  });

  it("stops listening when its element goes", async () => {
    const fixture = await render(Host);
    const checkbox = elementIn(fixture, "idg-checkbox");
    const removed = vi.spyOn(checkbox, "removeEventListener");
    fixture.destroy();
    expect(removed.mock.calls.map(([event]) => event)).toEqual(["idgChange", "focusout"]);
  });

  it("writes an empty value for a control that is reset to null: an empty text, and unchecked", async () => {
    const fixture = await render(Host);
    expect(elementIn(fixture, "idg-tabs").value).toBe("first");
    fixture.componentInstance.tab.reset(null);
    fixture.componentInstance.agreed.setValue(true);
    expect(elementIn(fixture, "idg-checkbox").checked).toBe(true);
    fixture.componentInstance.agreed.reset();
    expect(elementIn(fixture, "idg-tabs").value).toBe("");
    expect(elementIn(fixture, "idg-checkbox").checked).toBe(false);
  });

  it("is disabled and enabled through the form", async () => {
    const fixture = await render(Host);
    const checkbox = elementIn(fixture, "idg-checkbox");
    fixture.componentInstance.agreed.disable();
    expect(checkbox.disabled).toBe(true);
    fixture.componentInstance.agreed.enable();
    expect(checkbox.disabled).toBe(false);
  });

  it("writes no disabled state to an element that has no such property (the tabs)", async () => {
    const fixture = await render(Host);
    resetWrites();
    fixture.componentInstance.tab.disable();
    expect(writes).toEqual([]);
  });

  it("is touched when the focus leaves the element, and not when it moves inside it", async () => {
    const fixture = await render(Host);
    const checkbox = elementIn(fixture, "idg-checkbox");
    const label = elementIn(fixture, "#label");
    checkbox.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: label }));
    // Focus that moves within the element's shadow root is retargeted to the element itself.
    checkbox.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: checkbox }));
    expect(fixture.componentInstance.agreed.touched).toBe(false);
    checkbox.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
    await fixture.whenStable();
    expect(fixture.componentInstance.agreed.touched).toBe(true);
    expect(textOf(fixture, "#touched")).toBe("true");
  });
});

describe("an element whose directive is not imported", () => {
  it("is refused, naming what is missing: the directive defines the element and the accessor writes through it", async () => {
    const Host = templateHost(`<idg-input ngModel></idg-input>`, [FormsModule, IdgValueAccessor]);
    await expect(render(Host)).rejects.toThrow(/ELEMENT_WRAPPER/);
  });

  it("is refused inside another element's directive too, whose element is not the control", async () => {
    const Host = templateHost(`<idg-tabs><idg-input ngModel></idg-input></idg-tabs>`, [
      FormsModule,
      Tabs,
      IdgValueAccessor,
    ]);
    await expect(render(Host)).rejects.toThrow(/ELEMENT_WRAPPER/);
  });
});
