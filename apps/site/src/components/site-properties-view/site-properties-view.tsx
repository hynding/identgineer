import { Component, Element, Prop, State, h } from "@stencil/core";
import type { DashboardErrorCode, DashboardSource, TrackedProperty } from "@identgineer/components";
import type { CmsPropertyManager } from "@identgineer/tracking/dashboard";
import type { SiteBackend } from "../../account/backend";
import { PROPERTY_TEXT, domainError, nameError } from "../../account/property-form";
import {
  DEFAULT_RANGE,
  FAILURE_TEXT,
  dashboardSearch,
  failureCode,
} from "../../account/dashboard-state";
import { trackerSnippet } from "../../account/tracker-snippet";

type Properties =
  | { readonly kind: "loading" }
  | { readonly kind: "loaded"; readonly properties: readonly TrackedProperty[] }
  | { readonly kind: "failed"; readonly code: DashboardErrorCode };

/** What one property's card is doing besides being listed. */
type Mode =
  | { readonly kind: "idle" }
  | { readonly kind: "renaming"; readonly error?: string }
  | { readonly kind: "key"; readonly key: string }
  | { readonly kind: "removing"; readonly events: EventCount };

/** The events a removal would delete: being counted, counted, or not to be read. */
type EventCount = number | "counting" | "unknown";

const EVENT_COUNT = new Intl.NumberFormat("en");

/** What the removal's confirmation says goes with the property's events. */
function eventsGone(events: EventCount): string {
  if (events === "counting") return "Counting its events…";
  const consent = "and the consent its visitors gave, are deleted with it, for good.";
  if (events === "unknown") return `Its events, however many, ${consent}`;
  return `Its ${EVENT_COUNT.format(events)} ${events === 1 ? "event" : "events"}, ${consent}`;
}

interface CreateErrors {
  readonly name?: string;
  readonly domain?: string;
  readonly form?: string;
}

const writeCode = (error: unknown): string =>
  typeof error === "object" && error !== null ? String((error as { code?: unknown }).code) : "";

/** What a refused write means to the visitor, by the manager's code. */
function writeFailure(error: unknown): string {
  const code = writeCode(error);
  if (code === "limit-reached") return PROPERTY_TEXT.limitReached;
  if (code in FAILURE_TEXT) return FAILURE_TEXT[code as DashboardErrorCode];
  return "The change could not be made. Check what you wrote and try again.";
}

/** Focuses an element of ours, or the control inside a component's shadow root. */
function focusControl(element: Element | null): void {
  const target =
    element?.shadowRoot?.querySelector<HTMLElement>("button, a[href], input") ??
    (element as HTMLElement | null);
  target?.focus();
}

/** A property's host, from the `https://host` origin the source gives, as text to show. */
function hostOf(property: TrackedProperty): string | undefined {
  return property.origin?.replace(/^https:\/\//, "");
}

/**
 * A host with a chance to break after each dot: its labels, each ending in its dot but the last,
 * a `<wbr>` between them, so a host too long for its card breaks between labels before inside one.
 */
function hostLabels(host: string) {
  const labels = host.split(".");
  return labels.map((label, index) =>
    index === labels.length - 1 ? label : [`${label}.`, <wbr />],
  );
}

/**
 * The signed-in visitor's properties, as the dashboard's source lists them (a name and a domain,
 * never the ingest key), each with a link to its dashboard, and the snippet that adds the tracker to
 * a site. Every name and domain is text from the backend and is drawn as text, isolated in `<bdi>`.
 * With a manager the visitor also creates, renames and removes their properties, and sees a
 * property's ingest key in a complete snippet when it is created or when they ask for it, never
 * otherwise; the key is dropped from the page as soon as they are done with it.
 */
@Component({ tag: "site-properties-view" })
export class SitePropertiesView {
  @Element() private readonly host!: HTMLElement;

  @Prop() readonly source?: DashboardSource;
  @Prop() readonly backend?: SiteBackend;
  @Prop() readonly manager?: CmsPropertyManager;

  @State() private properties: Properties = { kind: "loading" };
  @State() private copyStatus = "";
  @State() private status = "";
  @State() private created: { readonly name: string; readonly key: string } | undefined;
  @State() private createErrors: CreateErrors = {};
  @State() private modes: Readonly<Record<string, Mode>> = {};
  @State() private failures: Readonly<Record<string, string>> = {};
  @State() private busy = false;

  /** What to focus once drawn: a selector inside this view. */
  private focusNext: string | undefined;

  componentDidRender(): void {
    const selector = this.focusNext;
    if (selector === undefined) return;
    this.focusNext = undefined;
    const element = this.host.querySelector(selector);
    if (element?.tagName === "IDG-INPUT") {
      void (element as HTMLIdgInputElement).setFocus();
    } else {
      focusControl(element);
    }
  }

  componentWillLoad(): void {
    void this.load();
  }

  private readonly load = async (): Promise<void> => {
    const source = this.source;
    if (source === undefined) return;
    this.properties = { kind: "loading" };
    try {
      this.properties = { kind: "loaded", properties: await source.listProperties() };
    } catch (error) {
      this.properties = { kind: "failed", code: failureCode(error) };
    }
  };

  private async copy(snippet: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(snippet);
      this.copyStatus = "Copied the snippet.";
    } catch {
      this.copyStatus = "Could not copy the snippet. Select the code and copy it instead.";
    }
  }

  private mode(id: string): Mode {
    return this.modes[id] ?? { kind: "idle" };
  }

  private setMode(id: string, mode: Mode): void {
    this.modes = { ...this.modes, [id]: mode };
    this.failures = Object.fromEntries(
      Object.entries(this.failures).filter(([property]) => property !== id),
    );
  }

  private fail(id: string, message: string): void {
    this.failures = { ...this.failures, [id]: message };
  }

  private replace(updated: TrackedProperty): void {
    if (this.properties.kind !== "loaded") return;
    this.properties = {
      kind: "loaded",
      properties: this.properties.properties.map((property) =>
        property.id === updated.id ? updated : property,
      ),
    };
  }

  private fieldValue(form: HTMLFormElement, name: string): string {
    const control = form.querySelector<HTMLIdgInputElement>(`idg-input[name="${name}"]`);
    return control?.value ?? "";
  }

  private readonly create = async (event: Event): Promise<void> => {
    event.preventDefault();
    const manager = this.manager;
    const form = event.target as HTMLFormElement;
    if (manager === undefined || this.busy) return;
    const name = this.fieldValue(form, "name");
    const domain = this.fieldValue(form, "domain").trim();
    const errors: CreateErrors = {
      ...(nameError(name) === undefined ? {} : { name: nameError(name) }),
      ...(domainError(domain) === undefined ? {} : { domain: domainError(domain) }),
    };
    this.createErrors = errors;
    if (errors.name !== undefined || errors.domain !== undefined) {
      this.focusNext = `form.property-create idg-input[name="${errors.name === undefined ? "domain" : "name"}"]`;
      return;
    }
    this.busy = true;
    try {
      const { property, ingestKey } = await manager.createProperty({ name, domain });
      this.created = { name: property.name, key: ingestKey };
      if (this.properties.kind === "loaded") {
        this.properties = { kind: "loaded", properties: [...this.properties.properties, property] };
      }
      form.querySelectorAll<HTMLIdgInputElement>("idg-input").forEach((control) => {
        control.value = "";
      });
      this.focusNext = "#property-created-title";
    } catch (error) {
      this.createErrors = { form: writeFailure(error) };
    } finally {
      this.busy = false;
    }
  };

  private readonly hideCreatedKey = (): void => {
    this.created = undefined;
    this.focusNext = "form.property-create idg-input[name='name']";
  };

  private async rename(property: TrackedProperty, form: HTMLFormElement): Promise<void> {
    const manager = this.manager;
    if (manager === undefined || this.busy) return;
    const name = this.fieldValue(form, "name");
    const error = nameError(name);
    if (error !== undefined) {
      this.setMode(property.id, { kind: "renaming", error });
      this.focusNext = `[data-property="${property.id}"] idg-input[name="name"]`;
      return;
    }
    this.busy = true;
    try {
      const renamed = await manager.renameProperty(property.id, name);
      this.replace(renamed);
      this.setMode(property.id, { kind: "idle" });
      this.status = `Renamed to ${renamed.name}.`;
      this.focusNext = `[data-property="${property.id}"] .property-rename`;
    } catch (failure) {
      this.fail(property.id, writeFailure(failure));
    } finally {
      this.busy = false;
    }
  }

  private async showKey(property: TrackedProperty): Promise<void> {
    const manager = this.manager;
    if (manager === undefined || this.busy) return;
    this.busy = true;
    try {
      this.setMode(property.id, { kind: "key", key: await manager.revealIngestKey(property.id) });
      this.focusNext = `[data-property="${property.id}"] .property-key-hide`;
    } catch (failure) {
      this.fail(property.id, writeFailure(failure));
    } finally {
      this.busy = false;
    }
  }

  /** Asks to confirm a removal, and counts the events it would delete meanwhile. */
  private async startRemoval(property: TrackedProperty): Promise<void> {
    const manager = this.manager;
    if (manager === undefined) return;
    this.setMode(property.id, { kind: "removing", events: "counting" });
    this.focusNext = `[data-property="${property.id}"] .property-keep`;
    let events: EventCount;
    try {
      events = await manager.countEvents(property.id);
    } catch {
      // The removal does not need the count, so it is still offered, saying the events go too.
      events = "unknown";
    }
    // Only while that confirmation is still the one shown.
    if (this.mode(property.id).kind === "removing") {
      this.setMode(property.id, { kind: "removing", events });
    }
  }

  private async remove(property: TrackedProperty): Promise<void> {
    const manager = this.manager;
    if (manager === undefined || this.busy) return;
    this.busy = true;
    try {
      await manager.removeProperty(property.id);
      if (this.properties.kind === "loaded") {
        this.properties = {
          kind: "loaded",
          properties: this.properties.properties.filter((item) => item.id !== property.id),
        };
      }
      this.status = `Removed ${property.name}.`;
      this.focusNext = "form.property-create idg-input[name='name']";
    } catch (failure) {
      this.setMode(property.id, { kind: "idle" });
      this.fail(property.id, writeFailure(failure));
    } finally {
      this.busy = false;
    }
  }

  private renderSnippetCode(snippet: string, caption: string) {
    return (
      <figure class="code-sample">
        <figcaption class="code-head">
          <span class="code-language">TypeScript</span>
          <span class="code-caption">{caption}</span>
          <idg-button
            class="code-copy"
            variant="ghost"
            size="sm"
            onClick={() => void this.copy(snippet)}
          >
            <idg-icon slot="start" name="copy" />
            Copy<span class="visually-hidden"> the snippet</span>
          </idg-button>
        </figcaption>
        {/* Focusable, so a line wider than its column can be scrolled with the keyboard. */}
        <pre tabindex="0">
          <code>{snippet}</code>
        </pre>
      </figure>
    );
  }

  private renderCreate(backend: SiteBackend) {
    const errors = this.createErrors;
    const created = this.created;
    return [
      <form
        class="property-create"
        noValidate
        aria-labelledby="property-create-title"
        onSubmit={(event) => void this.create(event)}
      >
        <h2 id="property-create-title">Add a property</h2>
        {errors.form === undefined ? null : (
          <idg-alert variant="danger">
            <span slot="title">The property was not created</span>
            {errors.form}
          </idg-alert>
        )}
        <idg-field label="Name" error={errors.name} required>
          <idg-input name="name" required maxlength={80} autocomplete="off" />
        </idg-field>
        <idg-field
          label="Domain"
          hint="The site's host name, such as shop.example.com."
          error={errors.domain}
          required
        >
          <idg-input
            name="domain"
            required
            inputmode="url"
            autocapitalize="none"
            spellcheck="false"
            autocomplete="off"
          />
        </idg-field>
        <idg-button type="submit" loading={this.busy}>
          Create the property
        </idg-button>
      </form>,
      created === undefined ? null : (
        <section class="property-created" aria-labelledby="property-created-title">
          <h2 id="property-created-title" tabindex="-1">
            <bdi>{created.name}</bdi> is ready
          </h2>
          <p>
            Here is the snippet for its pages, with its ingest key. The key is shown now and again
            only when you ask for it.
          </p>
          {this.renderSnippetCode(
            trackerSnippet(backend, created.key),
            "The tracker, with its key",
          )}
          <idg-button variant="secondary" onClick={this.hideCreatedKey}>
            Done, hide the key
          </idg-button>
        </section>
      ),
    ];
  }

  private renderActions(property: TrackedProperty, backend: SiteBackend | undefined) {
    if (this.manager === undefined) return null;
    const mode = this.mode(property.id);
    const failure = this.failures[property.id];
    const name = <bdi>{property.name}</bdi>;
    return [
      failure === undefined ? null : (
        <idg-alert variant="danger" class="property-failure">
          {failure}
        </idg-alert>
      ),
      mode.kind === "renaming" ? (
        <form
          class="property-rename-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void this.rename(property, event.target as HTMLFormElement);
          }}
        >
          <idg-field label="New name" error={mode.error} required>
            <idg-input name="name" required maxlength={80} value={property.name} />
          </idg-field>
          <idg-cluster gap="s">
            <idg-button type="submit" size="sm" loading={this.busy}>
              Save the name
            </idg-button>
            <idg-button
              variant="ghost"
              size="sm"
              onClick={() => {
                this.setMode(property.id, { kind: "idle" });
                this.focusNext = `[data-property="${property.id}"] .property-rename`;
              }}
            >
              Cancel
            </idg-button>
          </idg-cluster>
        </form>
      ) : null,
      mode.kind === "key" && backend !== undefined ? (
        <div class="property-key">
          {this.renderSnippetCode(trackerSnippet(backend, mode.key), "The tracker, with its key")}
          <idg-button
            class="property-key-hide"
            variant="secondary"
            size="sm"
            onClick={() => {
              this.setMode(property.id, { kind: "idle" });
              this.focusNext = `[data-property="${property.id}"] .property-key-show`;
            }}
          >
            Hide the key
          </idg-button>
        </div>
      ) : null,
      mode.kind === "removing" ? (
        <div class="property-remove" role="group" aria-label="Confirm the removal">
          <p>
            Remove {name}? Its settings and its key go with it, and a site that still sends with the
            key is refused.
          </p>
          {/* Drawn with the confirmation and filled in place, so the count is announced. */}
          <p class="property-remove-count" role="status">
            {eventsGone(mode.events)}
          </p>
          <idg-cluster gap="s">
            <idg-button
              variant="danger"
              size="sm"
              loading={this.busy}
              onClick={() => void this.remove(property)}
            >
              Remove the property
            </idg-button>
            <idg-button
              class="property-keep"
              variant="secondary"
              size="sm"
              onClick={() => {
                this.setMode(property.id, { kind: "idle" });
                this.focusNext = `[data-property="${property.id}"] .property-remove-start`;
              }}
            >
              Keep it
            </idg-button>
          </idg-cluster>
        </div>
      ) : null,
      mode.kind === "idle" ? (
        <idg-cluster gap="s" class="property-actions">
          <idg-button
            class="property-rename"
            variant="ghost"
            size="sm"
            onClick={() => {
              this.setMode(property.id, { kind: "renaming" });
              this.focusNext = `[data-property="${property.id}"] idg-input[name="name"]`;
            }}
          >
            Rename<span class="visually-hidden"> {name}</span>
          </idg-button>
          <idg-button
            class="property-key-show"
            variant="ghost"
            size="sm"
            onClick={() => void this.showKey(property)}
          >
            Show the key<span class="visually-hidden"> of {name}</span>
          </idg-button>
          <idg-button
            class="property-remove-start"
            variant="ghost"
            size="sm"
            onClick={() => void this.startRemoval(property)}
          >
            Remove<span class="visually-hidden"> {name}</span>
          </idg-button>
        </idg-cluster>
      ) : null,
    ];
  }

  private renderList() {
    const state = this.properties;
    if (state.kind === "loading") {
      return (
        <p class="account-waiting" role="status">
          Loading your properties…
        </p>
      );
    }
    if (state.kind === "failed") {
      return (
        <div class="account-notice">
          <idg-alert variant="danger">
            <span slot="title">Your properties could not be loaded</span>
            {FAILURE_TEXT[state.code]}
          </idg-alert>
          <idg-button variant="secondary" onClick={() => void this.load()}>
            Try again
          </idg-button>
        </div>
      );
    }
    if (state.properties.length === 0) {
      return (
        <div class="account-empty">
          <idg-icon name="chart" size="lg" />
          <h2>No properties yet</h2>
          <p>
            A property is a site or an app you track. Add one here, put the snippet it gives you on
            its pages, and it is listed here with its dashboard.
          </p>
        </div>
      );
    }
    return (
      <ul class="property-list" aria-label="Your properties">
        {state.properties.map((property) => {
          const host = hostOf(property);
          return (
            <li class="property" data-property={property.id}>
              <h2 class="property-name">
                <bdi>{property.name}</bdi>
              </h2>
              {host === undefined ? null : (
                <p class="property-host">
                  <bdi>{hostLabels(host)}</bdi>
                </p>
              )}
              <idg-button
                variant="secondary"
                size="sm"
                href={`/dashboard/${dashboardSearch({ propertyId: property.id, range: DEFAULT_RANGE })}`}
              >
                <idg-icon slot="start" name="chart" />
                Open its dashboard
              </idg-button>
              {this.renderActions(property, this.backend)}
            </li>
          );
        })}
      </ul>
    );
  }

  private renderSnippet(backend: SiteBackend) {
    const snippet = trackerSnippet(backend);
    return (
      <section class="property-snippet" aria-labelledby="snippet-title">
        <h2 id="snippet-title">Add the tracker to a site</h2>
        <p>
          The tracker sends page views to this site's CMS once the visitor agrees, and nothing
          before. Put the property's ingest key in place of the placeholder: Show the key gives it.
        </p>
        {this.renderSnippetCode(snippet, "The tracker on a property's pages")}
        <p class="visually-hidden" role="status">
          {this.copyStatus}
        </p>
      </section>
    );
  }

  render() {
    return (
      <div class="properties">
        <p class="visually-hidden" role="status">
          {this.status}
        </p>
        {this.manager === undefined || this.backend === undefined
          ? null
          : this.renderCreate(this.backend)}
        {this.renderList()}
        {this.backend === undefined ? null : this.renderSnippet(this.backend)}
      </div>
    );
  }
}
