import { Component, Prop, State, h } from "@stencil/core";
import type { DashboardErrorCode, DashboardSource, TrackedProperty } from "@identgineer/components";
import type { SiteBackend } from "../../account/backend";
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

/** A property's host, from the `https://host` origin the source gives, as text to show. */
function hostOf(property: TrackedProperty): string | undefined {
  return property.origin?.replace(/^https:\/\//, "");
}

/**
 * The signed-in visitor's properties, as the dashboard's source lists them (a name and a domain,
 * never the ingest key), each with a link to its dashboard, and the snippet that adds the tracker to
 * a site. Every name and domain is text from the backend and is drawn as text, isolated in `<bdi>`.
 * Creating, renaming and removing a property is the CMS's: the site has no client for it.
 */
@Component({ tag: "site-properties-view" })
export class SitePropertiesView {
  @Prop() readonly source?: DashboardSource;
  @Prop() readonly backend?: SiteBackend;

  @State() private properties: Properties = { kind: "loading" };
  @State() private copyStatus = "";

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
            A property is a site or an app you track. Create one in the CMS, which shows its ingest
            key, add the snippet below to its pages, and it is listed here with its dashboard.
          </p>
        </div>
      );
    }
    return (
      <ul class="property-list" aria-label="Your properties">
        {state.properties.map((property) => {
          const host = hostOf(property);
          return (
            <li class="property">
              <h2 class="property-name">
                <bdi>{property.name}</bdi>
              </h2>
              {host === undefined ? null : (
                <p class="property-host">
                  <bdi>{host}</bdi>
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
          before. Put the property's ingest key, which the CMS shows, in place of the placeholder.
        </p>
        <figure class="code-sample">
          <figcaption class="code-head">
            <span class="code-language">TypeScript</span>
            <span class="code-caption">The tracker on a property's pages</span>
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
        <p class="visually-hidden" role="status">
          {this.copyStatus}
        </p>
        <p class="property-note">
          Properties are created, renamed and removed in the CMS; this page lists them.
        </p>
      </section>
    );
  }

  render() {
    return (
      <div class="properties">
        {this.renderList()}
        {this.backend === undefined ? null : this.renderSnippet(this.backend)}
      </div>
    );
  }
}
