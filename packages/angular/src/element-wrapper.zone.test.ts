// @vitest-environment happy-dom
// zone.js patches the globals it is loaded into, so the app with a zone has a file of its own.
import "zone.js";
import { Component, NgZone, provideZoneChangeDetection } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  definesInZone,
  FakeDirective,
  initTestBed,
  resetWrites,
  writes,
  writesInZone,
} from "./test-support";

initTestBed();

beforeEach(() => {
  resetWrites();
  TestBed.configureTestingModule({ providers: [provideZoneChangeDetection()] });
});

afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
});

@Component({
  selector: "test-host",
  imports: [FakeDirective],
  template: `<idg-fake [label]="label" (idgChange)="heard($event.detail.value)"></idg-fake>
    <p>{{ label }}</p>`,
})
class Host {
  label = "start";
  inZone = false;
  heard(value: string): void {
    this.inZone = NgZone.isInAngularZone();
    this.label = value;
  }
}

it("runs in a zone app: an event's handler runs in Angular's zone, and the page follows it", async () => {
  const fixture = TestBed.createComponent(Host);
  fixture.autoDetectChanges();
  await fixture.whenStable();
  const element = (fixture.nativeElement as HTMLElement).querySelector("idg-fake");
  element?.dispatchEvent(new CustomEvent("idgChange", { detail: { value: "typed" } }));
  await fixture.whenStable();
  expect(fixture.componentInstance.inZone).toBe(true);
  expect((fixture.nativeElement as HTMLElement).querySelector("p")?.textContent).toBe("typed");
  expect(writes).toEqual(["label=start", "label=typed"]);
});

it("writes outside Angular's zone, so that the element's own re-render tasks start no check of the page", async () => {
  const fixture = TestBed.createComponent(Host);
  fixture.autoDetectChanges();
  await fixture.whenStable();
  expect(writesInZone).toEqual([false]);
  expect(writes).toEqual(["label=start"]);
});

it("defines and upgrades its element outside Angular's zone, as it writes, for the same reason", async () => {
  const upgradesInZone: boolean[] = [];
  vi.spyOn(customElements, "upgrade").mockImplementation(() => {
    upgradesInZone.push(NgZone.isInAngularZone());
  });
  const fixture = TestBed.createComponent(Host);
  fixture.autoDetectChanges();
  await fixture.whenStable();
  expect(definesInZone).toEqual([false]);
  expect(upgradesInZone).toEqual([false]);
});
