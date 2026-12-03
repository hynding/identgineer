import { Component, Prop, State, h } from "@stencil/core";
import {
  STAT_RANGES,
  type DashboardErrorCode,
  type DashboardSource,
  type EventPage,
  type EventSort,
  type StatRange,
  type StatSummary,
  type TrackedProperty,
} from "@identgineer/components";
import {
  FAILURE_TEXT,
  RANGE_LABELS,
  dashboardChoice,
  dashboardSearch,
  failureCode,
  latestOnly,
  statFigures,
  type DashboardChoice,
} from "../../account/dashboard-state";

type Load<T> =
  | { readonly kind: "loading" }
  | { readonly kind: "loaded"; readonly value: T }
  | { readonly kind: "failed"; readonly code: DashboardErrorCode };

const PAGE_SIZE = 10;

interface Events {
  readonly page: number;
  readonly sort: EventSort | undefined;
  readonly loading: boolean;
  readonly answer: EventPage | undefined;
  readonly error: DashboardErrorCode | undefined;
}

const NO_EVENTS: Events = {
  page: 1,
  sort: undefined,
  loading: true,
  answer: undefined,
  error: undefined,
};

/**
 * The dashboard of one of the signed-in visitor's properties: a picker of their properties, a range,
 * the summary's three figures with their trend, and the events a page at a time. The library's
 * dashboard elements draw it; this asks the source, as the visitor, and hands the answers over.
 * Each kind of request answers only while it is the latest of its kind, so a slow answer for a
 * property or range the visitor has moved on from is dropped. The choice is kept in the address.
 */
@Component({ tag: "site-dashboard-view" })
export class SiteDashboardView {
  @Prop() readonly source?: DashboardSource;

  @State() private properties: Load<readonly TrackedProperty[]> = { kind: "loading" };
  @State() private choice: DashboardChoice = { propertyId: undefined, range: "7d" };
  @State() private summary: Load<StatSummary> | undefined;
  @State() private events: Events = NO_EVENTS;

  private readonly summaries = latestOnly();
  private readonly eventRequests = latestOnly();

  componentWillLoad(): void {
    void this.loadProperties();
  }

  private readonly loadProperties = async (): Promise<void> => {
    const source = this.source;
    if (source === undefined) return;
    this.properties = { kind: "loading" };
    try {
      const properties = await source.listProperties();
      this.properties = { kind: "loaded", value: properties };
      this.choose(dashboardChoice(location.search, properties));
    } catch (error) {
      this.properties = { kind: "failed", code: failureCode(error) };
    }
  };

  private choose(choice: DashboardChoice): void {
    this.choice = choice;
    history.replaceState(null, "", `${location.pathname}${dashboardSearch(choice)}`);
    if (choice.propertyId === undefined) return;
    void this.loadSummary();
    void this.loadEvents(1, undefined);
  }

  private readonly loadSummary = async (): Promise<void> => {
    const { source } = this;
    const { propertyId, range } = this.choice;
    if (source === undefined || propertyId === undefined) return;
    const current = this.summaries();
    this.summary = { kind: "loading" };
    try {
      const value = await source.summary(propertyId, range);
      if (current()) this.summary = { kind: "loaded", value };
    } catch (error) {
      if (current()) this.summary = { kind: "failed", code: failureCode(error) };
    }
  };

  private async loadEvents(page: number, sort: EventSort | undefined): Promise<void> {
    const { source } = this;
    const { propertyId } = this.choice;
    if (source === undefined || propertyId === undefined) return;
    const current = this.eventRequests();
    this.events = { ...this.events, loading: true, error: undefined };
    try {
      const answer = await source.listEvents(propertyId, {
        page,
        pageSize: PAGE_SIZE,
        ...(sort === undefined ? {} : { sort }),
      });
      if (current()) this.events = { page, sort, loading: false, answer, error: undefined };
    } catch (error) {
      if (current()) {
        this.events = { ...this.events, loading: false, error: failureCode(error) };
      }
    }
  }

  private readonly propertyChosen = (event: CustomEvent<{ readonly value: string }>): void => {
    if (this.properties.kind !== "loaded" || event.detail.value === this.choice.propertyId) return;
    const property = this.properties.value.find((candidate) => candidate.id === event.detail.value);
    if (property === undefined) return;
    this.events = NO_EVENTS;
    this.choose({ ...this.choice, propertyId: property.id });
  };

  private readonly rangeChosen = (event: CustomEvent<{ readonly value: string }>): void => {
    const range = STAT_RANGES.find((candidate) => candidate === event.detail.value);
    if (range === undefined || range === this.choice.range) return;
    this.choice = { ...this.choice, range };
    history.replaceState(null, "", `${location.pathname}${dashboardSearch(this.choice)}`);
    void this.loadSummary();
  };

  private readonly pageChosen = (event: CustomEvent<{ readonly page: number }>): void => {
    // The table moves to the page once its events have arrived.
    event.preventDefault();
    void this.loadEvents(event.detail.page, this.events.sort);
  };

  private readonly sortChosen = (event: CustomEvent<EventSort>): void => {
    void this.loadEvents(1, { key: event.detail.key, direction: event.detail.direction });
  };

  private renderControls(properties: readonly TrackedProperty[]) {
    return (
      <div class="dashboard-controls">
        <idg-property-picker
          label="Property"
          properties={[...properties]}
          value={this.choice.propertyId ?? ""}
          onIdgChange={this.propertyChosen}
        />
        <idg-field label="Range">
          <idg-select value={this.choice.range} onIdgChange={this.rangeChosen}>
            {STAT_RANGES.map((range: StatRange) => (
              <option value={range}>{RANGE_LABELS[range]}</option>
            ))}
          </idg-select>
        </idg-field>
      </div>
    );
  }

  private renderFigures() {
    const summary = this.summary;
    if (summary === undefined || summary.kind === "loading") {
      return (
        <p class="account-waiting" role="status">
          Loading the figures…
        </p>
      );
    }
    if (summary.kind === "failed") {
      return (
        <div class="account-notice">
          <idg-alert variant="danger">
            <span slot="title">The figures could not be loaded</span>
            {FAILURE_TEXT[summary.code]}
          </idg-alert>
          <idg-button variant="secondary" onClick={() => void this.loadSummary()}>
            Try again
          </idg-button>
        </div>
      );
    }
    return (
      <ul class="dashboard-figures" aria-label="Figures">
        {statFigures(summary.value).map((figure) => (
          <li>
            <idg-card variant="outlined" padding="sm">
              <idg-stat
                label={figure.label}
                value={figure.value}
                direction={figure.direction}
                {...(figure.delta === undefined ? {} : { delta: figure.delta })}
                {...(figure.period === undefined ? {} : { period: figure.period })}
              >
                <idg-sparkline
                  slot="chart"
                  values={[...figure.series]}
                  label={figure.seriesLabel}
                  area
                />
              </idg-stat>
            </idg-card>
          </li>
        ))}
      </ul>
    );
  }

  private renderEvents() {
    const { events } = this;
    return (
      <idg-event-table
        caption="Tracked events, newest first unless sorted"
        sortable
        page={events.page}
        pageSize={PAGE_SIZE}
        total={events.answer?.total ?? 0}
        events={events.answer === undefined ? undefined : [...events.answer.events]}
        loading={events.loading}
        sortKey={events.sort?.key ?? ""}
        sortDirection={events.sort?.direction ?? "descending"}
        {...(events.error === undefined ? {} : { error: FAILURE_TEXT[events.error] })}
        onIdgPageChange={this.pageChosen}
        onIdgSort={this.sortChosen}
      />
    );
  }

  render() {
    const { properties } = this;
    if (properties.kind === "loading") {
      return (
        <p class="account-waiting" role="status">
          Loading your properties…
        </p>
      );
    }
    if (properties.kind === "failed") {
      return (
        <div class="account-notice">
          <idg-alert variant="danger">
            <span slot="title">Your properties could not be loaded</span>
            {FAILURE_TEXT[properties.code]}
          </idg-alert>
          <idg-button variant="secondary" onClick={() => void this.loadProperties()}>
            Try again
          </idg-button>
        </div>
      );
    }
    if (properties.value.length === 0) {
      return (
        <div class="account-empty">
          <idg-icon name="chart" size="lg" />
          <h2>Nothing to show yet</h2>
          <p>
            The dashboard reads one of your properties, and you have none yet.{" "}
            <a href="/account/properties/">Your properties</a> says how to add one and the tracker
            to its pages.
          </p>
        </div>
      );
    }
    return (
      <div class="dashboard">
        {this.renderControls(properties.value)}
        <section class="dashboard-section" aria-labelledby="figures-title">
          <h2 id="figures-title">{RANGE_LABELS[this.choice.range]}</h2>
          {this.renderFigures()}
        </section>
        <section class="dashboard-section" aria-labelledby="events-title">
          <h2 id="events-title">Events</h2>
          {this.renderEvents()}
        </section>
      </div>
    );
  }
}
