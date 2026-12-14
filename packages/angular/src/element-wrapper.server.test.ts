// @vitest-environment node
// The JIT compiler stands in for the linker of a server build: either one is what lets Node run a
// partially compiled Angular library, Angular's own packages included.
import "@angular/compiler";
import {
  Component,
  Directive,
  provideZonelessChangeDetection,
  type OnChanges,
  type SimpleChanges,
} from "@angular/core";
import { bootstrapApplication, type BootstrapContext } from "@angular/platform-browser";
import { provideServerRendering, renderApplication } from "@angular/platform-server";
import { describe, expect, it, vi } from "vitest";
import { ElementWrapper, type BooleanInput } from "./element-wrapper.ts";

const define = vi.fn();

@Directive({ selector: "idg-fake", inputs: ["label", "disabled", "form"] })
class FakeDirective implements OnChanges {
  readonly #wrapper = new ElementWrapper<HTMLElement>({
    define,
    booleanProperties: ["disabled"],
    attributes: ["form"],
  });
  declare label: string | undefined;
  declare disabled: BooleanInput<boolean | undefined>;
  declare form: string | undefined;

  ngOnChanges(changes: SimpleChanges): void {
    this.#wrapper.write(changes);
  }
}

@Component({
  selector: "test-host",
  imports: [FakeDirective],
  template: `<idg-fake
    id="a"
    aria-label="b"
    [label]="label"
    [disabled]="false"
    [form]="'contact'"
    (idgChange)="(0)"
    >inside</idg-fake
  >`,
})
class Host {
  readonly label = "Name";
}

async function render(): Promise<string> {
  const bootstrap = (context: BootstrapContext) =>
    bootstrapApplication(
      Host,
      { providers: [provideServerRendering(), provideZonelessChangeDetection()] },
      context,
    );
  const page = await renderApplication(bootstrap, {
    document: "<html><head></head><body><test-host></test-host></body></html>",
  });
  const start = page.indexOf("<idg-fake");
  const end = page.indexOf("</idg-fake>") + "</idg-fake>".length;
  return start === -1 ? page : page.slice(start, end);
}

describe("on a server, with no DOM of the browser's", () => {
  it("has no custom element registry, which is what these tests stand on", () => {
    expect(typeof customElements).toBe("undefined");
    expect(typeof document).toBe("undefined");
  });

  it("imports every directive of the package without throwing, and defines nothing", async () => {
    const entry = await import("./index.ts");
    expect(Object.keys(entry)).toContain("IdgInput");
    expect(typeof customElements).toBe("undefined");
  });

  it("renders the tag with its children and the attributes the template writes, and no input, listener or definition", async () => {
    expect(await render()).toBe('<idg-fake id="a" aria-label="b">inside</idg-fake>');
    expect(define).not.toHaveBeenCalled();
  });
});
