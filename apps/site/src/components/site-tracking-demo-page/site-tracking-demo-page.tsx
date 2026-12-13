import { Build, Component, Prop, State, h } from "@stencil/core";
import {
  type DashboardErrorCode,
  type EventPage,
  type EventSort,
  type StatSummary,
} from "@identgineer/components";
import { createCmsDashboardSource } from "@identgineer/tracking/dashboard";
import {
  FAILURE_TEXT,
  RANGE_LABELS,
  failureCode,
  latestOnly,
  statFigures,
} from "../../account/dashboard-state";
import {
  DEMO_PROPERTY,
  MAX_HELD_EVENTS,
  MAX_LOGGED_REQUESTS,
  MAX_SEEN_EVENT_IDS,
  THROTTLE_RETRY_AFTER_SECONDS,
} from "../../sandbox/mock-collector/limits";
import type { HeldEvent } from "../../sandbox/mock-collector/held-events";
import type { LoggedRequest, NetworkMode } from "../../sandbox/mock-collector/mock-collector";
import { splitAfter, timeOf } from "../../sandbox/mock-common/text-breaks";
import { BANNER_LABELS, PREFERENCES_LABELS } from "../../sandbox/tracking-demo/consent-labels";
import { DEMO_ACTIONS, DEMO_EVENTS } from "../../sandbox/tracking-demo/demo-events";
import {
  DEMO_SETTINGS,
  DROPS_SHOWN,
  PROBES,
  createDemoSession,
  type DemoSession,
  type DemoView,
  type Outcome,
  type ProbeId,
  type ProbeResult,
} from "../../sandbox/tracking-demo/demo-session";
import { STORAGE_QUOTA_CHARACTERS } from "../../sandbox/tracking-demo/demo-storage";
import {
  INITIAL_EVENT_PAGE,
  INITIAL_EVENTS_PER_PAGE,
  INITIAL_SUMMARY,
  INITIAL_SUMMARY_RANGE,
  INITIAL_VIEW,
} from "../../sandbox/tracking-demo/initial-state";
import type { QueuedEvent } from "../../sandbox/tracking-demo/queue-view";
import { SiteShell } from "../../shell/site-shell";

/** The range the demo's dashboard shows: events are minutes old, so a day is the one that has bars. */
const DASHBOARD_RANGE = INITIAL_SUMMARY_RANGE;
const EVENTS_PER_PAGE = INITIAL_EVENTS_PER_PAGE;

/** The signature of the dashboard's source when the endpoint holds no event: what a new page has already read. */
const NOTHING_HELD = "-";

/** The id the banner finds the demo's preferences by. */
const PREFERENCES_ID = "tracking-preferences";

const STEPS: readonly string[] = [
  "Press an event button before you choose: nothing is recorded, and nothing is stored.",
  "Accept demo analytics, press the buttons, and watch the events wait, leave in one batch and reach the dashboard.",
  "Take the network down, press more buttons, bring it back: the events leave once, in order.",
  'Make the endpoint ask the tracker to wait, then withdraw your demo consent in "Demo choices" and see what the page stored go.',
];

const RESTARTED = "Started again. The tracker, its storage and the endpoint hold nothing.";

const NETWORKS: readonly {
  readonly mode: NetworkMode;
  readonly label: string;
  readonly said: string;
}[] = [
  { mode: "online", label: "Online", said: "The network is up." },
  { mode: "offline", label: "Offline", said: "The network is down. Events are held and not sent." },
  {
    mode: "throttled",
    label: "Asked to wait",
    said: `The endpoint answers 429 and asks the tracker to wait ${String(THROTTLE_RETRY_AFTER_SECONDS)} seconds.`,
  },
];

/** What a call by hand came to, in words: the answer and the reason the endpoint's list gives, or that it failed. */
function probeText(result: ProbeResult): string {
  if (result.kind === "failed") return "The network is down: the call failed.";
  return result.reason === undefined
    ? `Answered ${String(result.status)}.`
    : `Answered ${String(result.status)} (${result.reason}).`;
}

/** What a press did, in words. */
function outcomeText(name: string, outcome: Outcome): string {
  switch (outcome.kind) {
    case "ignored":
      return outcome.reason === undefined
        ? `Nothing was recorded for ${name}: ${outcome.state === "unknown" ? "you have not chosen yet" : "you declined"}.`
        : `Nothing was recorded for ${name}: your browser's ${outcome.reason === "gpc" ? "Global Privacy Control" : "Do Not Track"} setting denies consent.`;
    case "recorded":
      return outcome.dropped.length === 0
        ? `Recorded ${name}. It is waiting in the queue.`
        : `Recorded ${name}, and dropped: ${outcome.dropped.map((drop) => drop.message).join(" ")}`;
    case "dropped":
      return `Not recorded ${name}: ${outcome.dropped.map((drop) => drop.message).join(" ")}`;
  }
}

function withBreaks(pieces: readonly string[]) {
  return pieces.flatMap((part, index) => (index === 0 ? [part] : [<wbr />, part]));
}

/**
 * A sentence with a break offered after each `_` and `.`, so that an event's name or a property's
 * path in it (`newsletter_joined`, `options.events`) is cut between its parts before it is broken
 * inside one.
 */
function breakingText(text: string) {
  return withBreaks(splitAfter(text, "_."));
}

/** A name or key with a break offered after each `_`, `.`, `-` and `/`. */
function breakable(text: string) {
  return withBreaks(splitAfter(text, "_.-/"));
}

/** The properties of an event as `key: value` text nodes; a value is never read as markup. */
function propertiesText(
  properties: Readonly<Record<string, string | number | boolean>> | undefined,
): string {
  if (properties === undefined) return "";
  return Object.entries(properties)
    .map(([key, value]) => `${key}: ${String(value)}`)
    .join(", ");
}

function eventLine(event: {
  readonly name: string;
  readonly path?: string;
  readonly properties?: Readonly<Record<string, string | number | boolean>>;
}) {
  const properties = propertiesText(event.properties);
  return (
    <span class="tracking-event">
      <code>{breakable(event.name)}</code>
      {event.path === undefined ? null : <span> {breakable(event.path)}</span>}
      {properties === "" ? null : <span> {breakingText(properties)}</span>}
    </span>
  );
}

type Load<T> =
  | { readonly kind: "loading" }
  | { readonly kind: "loaded"; readonly value: T }
  | { readonly kind: "failed"; readonly code: DashboardErrorCode };

/**
 * The demonstration of the tracker: the library's consent components over a real tracker whose
 * `fetch`, beacon, storage and clock are the ones the page gives it, so what it sends goes to a
 * function in this page (`createMockCollector`), and what the dashboard reads comes from what that
 * function holds. Nothing leaves the page, and the site's own consent and tracker are not touched.
 * The tracker is made in the browser only. The page is drawn on the server as a new session shows
 * it (`INITIAL_VIEW`), the question and the figures included, so the script finds what is there and
 * nothing moves when it runs; the preferences are a dialog, which takes no room in the page.
 */
@Component({ tag: "site-tracking-demo-page" })
export class SiteTrackingDemoPage {
  /** The labels the CMS gives the navigation's pages, as JSON, from the prerenderer. */
  @Prop() readonly navigation: string = "";

  /** Counts what changed in the demo, so the page is drawn again. */
  @State() private revision = 0;
  @State() private run = 0;
  @State() private actionSaid: { readonly serial: number; readonly text: string } | undefined;
  @State() private networkSaid: { readonly serial: number; readonly text: string } | undefined;
  @State() private probeSaid: { readonly serial: number; readonly text: string } | undefined;
  @State() private summary: Load<StatSummary> = { kind: "loaded", value: INITIAL_SUMMARY };
  @State() private events: {
    readonly page: number;
    readonly sort: EventSort | undefined;
    readonly loading: boolean;
    readonly answer: EventPage | undefined;
    readonly error: DashboardErrorCode | undefined;
  } = { page: 1, sort: undefined, loading: false, answer: INITIAL_EVENT_PAGE, error: undefined };

  private session: DemoSession | undefined;
  private stop: (() => void) | undefined;
  private heard = NOTHING_HELD;
  private said = 0;
  private readonly summaries = latestOnly();
  private readonly eventRequests = latestOnly();
  private preferences: HTMLIdgConsentPreferencesElement | undefined;
  private heldHeight: number | undefined;
  private releaseHold: (() => void) | undefined;

  connectedCallback(): void {
    if (!Build.isBrowser) return;
    const session = createDemoSession();
    this.session = session;
    if (session.consent().get().reason !== undefined) this.keepBannerHeight();
    this.stop = session.subscribe(() => {
      this.revision += 1;
      this.refreshDashboard(session);
    });
  }

  /**
   * Under a browser privacy signal the consent question the server drew is replaced, when the script
   * runs, by one line saying the signal is honoured, and everything below would move up by the
   * difference. The server cannot draw that line from the first paint: the head script reads the
   * signals only in the build that tracks itself, and only to withhold the site's own question, so a
   * rule keyed on what it sets would be missing from the other build, and reading them in every
   * page's head script would cost every page its bytes. The banner keeps the height it was drawn
   * with instead (its own, not its block's, so that the button beside it stays where it was drawn
   * and the gap sits under the line). Only a change in the window's width, which lays the page out
   * again, lets it go: a phone's address bar hiding changes the height alone. Starting again draws
   * a new banner, which is given the same height. A style rule cannot hold a height it has not
   * measured and the policy forbids a style attribute, so it is set through the style object.
   */
  private keepBannerHeight(): void {
    const banner = this.banner();
    if (banner === null) return;
    this.heldHeight = banner.getBoundingClientRect().height;
    const width = window.innerWidth;
    const release = (): void => {
      if (window.innerWidth === width) return;
      this.heldHeight = undefined;
      this.releaseHold?.();
    };
    window.addEventListener("resize", release);
    this.releaseHold = () => {
      window.removeEventListener("resize", release);
      const current = this.banner();
      if (current !== null) current.style.minBlockSize = "";
      this.releaseHold = undefined;
    };
    this.applyHeldHeight();
  }

  private banner(): HTMLElement | null {
    return document.querySelector<HTMLElement>(".tracking-consent idg-consent-banner");
  }

  private applyHeldHeight(): void {
    if (this.heldHeight === undefined) return;
    const banner = this.banner();
    if (banner !== null) banner.style.minBlockSize = `${String(this.heldHeight)}px`;
  }

  componentDidRender(): void {
    this.applyHeldHeight();
  }

  disconnectedCallback(): void {
    this.releaseHold?.();
    this.heldHeight = undefined;
    this.stop?.();
    this.stop = undefined;
    this.session?.dispose();
    this.session = undefined;
  }

  private source(session: DemoSession) {
    return createCmsDashboardSource({
      baseUrl: session.dashboard.baseUrl,
      fetch: session.dashboard.fetch,
    });
  }

  /** The dashboard asks again when what the endpoint holds changes, never on a timer. */
  private refreshDashboard(session: DemoSession): void {
    const signature =
      session
        .view()
        .delivered.map((event) => event.id)
        .join(",") || "-";
    if (signature === this.heard) return;
    this.heard = signature;
    void this.loadSummary(session);
    void this.loadEvents(session, this.events.page, this.events.sort);
  }

  private async loadSummary(session: DemoSession): Promise<void> {
    const current = this.summaries();
    try {
      const value = await this.source(session).summary(DEMO_PROPERTY.documentId, DASHBOARD_RANGE);
      if (current()) this.summary = { kind: "loaded", value };
    } catch (error) {
      if (current()) this.summary = { kind: "failed", code: failureCode(error) };
    }
  }

  private async loadEvents(
    session: DemoSession,
    page: number,
    sort: EventSort | undefined,
  ): Promise<void> {
    const current = this.eventRequests();
    this.events = { ...this.events, loading: true, error: undefined };
    try {
      const answer = await this.source(session).listEvents(DEMO_PROPERTY.documentId, {
        page,
        pageSize: EVENTS_PER_PAGE,
        ...(sort === undefined ? {} : { sort }),
      });
      if (current()) this.events = { page, sort, loading: false, answer, error: undefined };
    } catch (error) {
      if (current()) this.events = { ...this.events, loading: false, error: failureCode(error) };
    }
  }

  private say(text: string): { readonly serial: number; readonly text: string } {
    this.said += 1;
    return { serial: this.said, text };
  }

  private readonly startAgain = (): void => {
    const { session } = this;
    if (session === undefined) return;
    // What was asked of the old endpoint is answered to no one, and the new one holds nothing.
    this.summaries();
    this.eventRequests();
    this.heard = NOTHING_HELD;
    this.summary = { kind: "loaded", value: INITIAL_SUMMARY };
    this.events = {
      page: 1,
      sort: undefined,
      loading: false,
      answer: INITIAL_EVENT_PAGE,
      error: undefined,
    };
    this.actionSaid = undefined;
    this.networkSaid = undefined;
    this.probeSaid = undefined;
    session.restart();
    this.run += 1;
  };

  /**
   * Opens the demo's preferences, as the banner's third button does. The button is given focus
   * first: a browser that does not focus a clicked button (Safari's) would otherwise leave the
   * dialog nothing to return focus to when it closes. The banner's own button needs the same of the
   * library, which is tracked in issue 115.
   */
  private readonly openPreferences = (event: MouseEvent): void => {
    (event.currentTarget as HTMLElement | null)?.shadowRoot?.querySelector("button")?.focus();
    void this.preferences?.open();
  };

  private readonly probe = async (id: ProbeId): Promise<void> => {
    const { session } = this;
    if (session === undefined) return;
    const run = this.run;
    const result = await session.probe(id);
    // An answer to a call of a run that was started again is for no one.
    if (run === this.run && session === this.session) {
      this.probeSaid = this.say(probeText(result));
    }
  };

  /**
   * The consent question goes away once it is answered, by its own buttons or by saving in the
   * preferences it opened, and the library gives focus back to what had it, or else to the page's
   * main landmark, which this page's layout draws inside a shadow tree the library cannot search.
   * When that leaves focus on the body, it goes to the heading of the section the question was in,
   * after the frame in which the library moves it.
   */
  private readonly choiceMade = (): void => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          document.getElementById("tracking-consent")?.focus();
        }
      });
    });
  };

  private renderNotice() {
    return (
      <aside class="demo-notice" aria-labelledby="demo-notice-title">
        <p class="demo-notice-title" id="demo-notice-title">
          A demo
        </p>
        <p>
          Nothing you do here is sent to any server. The tracker is the library&apos;s own, and the
          endpoint it sends to and the dashboard it feeds are small programs in this page. What they
          hold is gone when you close the page or start again, and this site&apos;s own consent
          choice is neither read nor changed. The browser may still fetch more of this site&apos;s
          own script files the first time it draws a part of the page.
        </p>
      </aside>
    );
  }

  private renderIntroduction() {
    return (
      <section class="demo-section" aria-labelledby="demo-try">
        <h2 id="demo-try">What to try</h2>
        <ol class="demo-steps">
          {STEPS.map((step) => (
            <li>{step}</li>
          ))}
        </ol>
        <idg-button variant="secondary" onClick={this.startAgain}>
          Start again
        </idg-button>
        <p role="status" class="demo-restarted">
          {this.run === 0 ? null : <span key={this.run}>{RESTARTED}</span>}
        </p>
      </section>
    );
  }

  private renderConsent(session: DemoSession | undefined) {
    return (
      <section class="demo-section" aria-labelledby="tracking-consent">
        <h2 id="tracking-consent" tabindex={-1}>
          Consent
        </h2>
        <p class="demo-lede">
          The tracker records nothing until the visitor accepts, and a browser&apos;s Global Privacy
          Control or Do Not Track setting denies it whatever was chosen. The choice is kept in this
          demo&apos;s own storage, not in your browser&apos;s.
        </p>
        <div class="tracking-consent">
          <idg-consent-banner
            consent={session?.consent()}
            placement="inline"
            announceSignal
            asking
            preferences={PREFERENCES_ID}
            onIdgConsentChange={this.choiceMade}
            labels={BANNER_LABELS}
          />
          <idg-button variant="ghost" size="sm" onClick={this.openPreferences}>
            Demo choices
          </idg-button>
        </div>
        {session === undefined ? null : (
          <idg-consent-preferences
            id={PREFERENCES_ID}
            consent={session.consent()}
            modal
            onIdgConsentChange={this.choiceMade}
            labels={PREFERENCES_LABELS}
            ref={(element) => {
              this.preferences = element;
            }}
          />
        )}
      </section>
    );
  }

  private renderNetwork(view: DemoView) {
    return (
      <section class="demo-section" aria-labelledby="tracking-network">
        <h2 id="tracking-network">Network</h2>
        <div class="demo-choice" role="group" aria-label="Network">
          {NETWORKS.map(({ mode, label, said }) => (
            <idg-button
              variant={view.network === mode ? "secondary" : "ghost"}
              size="sm"
              onClick={() => {
                this.session?.setNetwork(mode);
                this.networkSaid = this.say(said);
              }}
            >
              {label}
              {view.network === mode ? <span class="visually-hidden"> (shown)</span> : null}
            </idg-button>
          ))}
        </div>
        <p role="status" class="tracking-said">
          {this.networkSaid === undefined ? null : (
            <span key={this.networkSaid.serial}>{breakingText(this.networkSaid.text)}</span>
          )}
        </p>
      </section>
    );
  }

  private renderActions() {
    return (
      <section class="demo-section" aria-labelledby="tracking-actions">
        <h2 id="tracking-actions">Events</h2>
        <p class="demo-lede">
          The tracker is told to record these events. It declares {Object.keys(DEMO_EVENTS).length}{" "}
          of them, and drops what is not declared or allowed; the queue holds at most{" "}
          {DEMO_SETTINGS.maxQueueEvents} events and {DEMO_SETTINGS.maxQueueBytes} bytes, and it
          sends after {DEMO_SETTINGS.flushInterval / 1000} seconds or {DEMO_SETTINGS.maxBatchSize}{" "}
          events.
        </p>
        <div class="demo-choice">
          {DEMO_ACTIONS.map((action) => (
            <idg-button
              variant="secondary"
              size="sm"
              onClick={() => {
                const outcome = this.session?.perform(action);
                if (outcome === undefined) return;
                const name = action.kind === "page" ? "a page view" : action.name;
                this.actionSaid = this.say(outcomeText(name, outcome));
              }}
            >
              {action.label}
            </idg-button>
          ))}
          <idg-button
            variant="ghost"
            size="sm"
            onClick={() => {
              this.session?.flush();
              this.actionSaid = this.say(
                "Sent what was waiting, without waiting for the interval.",
              );
            }}
          >
            Send now
          </idg-button>
        </div>
        <p role="status" class="tracking-said">
          {this.actionSaid === undefined ? null : (
            <span key={this.actionSaid.serial}>{breakingText(this.actionSaid.text)}</span>
          )}
        </p>
      </section>
    );
  }

  private eventList(
    title: string,
    empty: string,
    events: readonly QueuedEvent[] | readonly HeldEvent[],
  ) {
    return (
      <div class="tracking-list">
        <h3>
          {title} ({events.length})
        </h3>
        {events.length === 0 ? (
          <p class="demo-empty">{empty}</p>
        ) : (
          <ol class="demo-log">
            {events.map((event) => (
              <li>
                {eventLine({
                  name: event.name,
                  ...(event.path === undefined ? {} : { path: event.path }),
                  ...(event.properties === undefined ? {} : { properties: event.properties }),
                })}
              </li>
            ))}
          </ol>
        )}
      </div>
    );
  }

  private renderQueue(view: DemoView) {
    const { storage } = view;
    const stored = [...storage.local, ...storage.session];
    return (
      <section class="demo-section" aria-labelledby="tracking-queue">
        <h2 id="tracking-queue">Where the events are</h2>
        <div class="tracking-list">
          <h3>Stored by the tracker</h3>
          {stored.length === 0 ? (
            <p class="demo-empty">Nothing is stored.</p>
          ) : (
            <ul class="demo-log">
              {stored.map((entry) => (
                <li>
                  <code>{breakable(entry.key)}</code> <span>{entry.characters} characters</span>
                </li>
              ))}
            </ul>
          )}
          <p class="demo-lede">
            {storage.counts.writes} writes and {storage.counts.removals} removals so far.
          </p>
        </div>
        {this.eventList("Waiting", "No event is waiting.", view.waiting)}
        {this.eventList("In flight", "No request is waiting for an answer.", view.inFlight)}
        {this.eventList("Held by the endpoint", "The endpoint holds no event.", view.delivered)}
        <div class="tracking-list">
          <h3>Dropped ({view.drops.length})</h3>
          {view.drops.length === 0 ? (
            <p class="demo-empty">The tracker has dropped nothing.</p>
          ) : (
            <ol class="demo-log">
              {view.drops.map((drop) => (
                <li>
                  <code>{breakable(drop.code)}</code> <span>{breakingText(drop.message)}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>
    );
  }

  private requestLine(request: LoggedRequest) {
    return (
      <li>
        <span>
          <code>{request.via}</code> at {timeOf(request.receivedAt)}:{" "}
          <strong>{request.status}</strong>
          {request.reason === undefined ? null : <span> {breakingText(request.reason)}</span>}
        </span>
        <span>
          {request.eventCount} {request.eventCount === 1 ? "event" : "events"}, {request.stored}{" "}
          stored, {request.repeated} repeated, {request.skipped} skipped
        </span>
        {request.events.length === 0 ? null : (
          <ul class="demo-log">
            {request.events.map((event) => (
              <li>{eventLine(event)}</li>
            ))}
          </ul>
        )}
      </li>
    );
  }

  private renderRequests(view: DemoView) {
    return (
      <section class="demo-section" aria-labelledby="tracking-requests">
        <h2 id="tracking-requests">Requests</h2>
        <p class="demo-lede">
          Each request the endpoint received, newest last, with the answer it gave. The events are
          as the tracker minimised them: no visitor, and a referrer reduced to its host.
        </p>
        {view.requests.length === 0 ? (
          <p class="demo-empty">No request yet.</p>
        ) : (
          <ol class="demo-log tracking-requests">
            {view.requests.map((request) => this.requestLine(request))}
          </ol>
        )}
        <h3>Call the endpoint by hand</h3>
        <div class="demo-choice">
          {PROBES.map((probe) => (
            <idg-button
              variant="ghost"
              size="sm"
              onClick={() => {
                void this.probe(probe.id);
              }}
            >
              {probe.label}
            </idg-button>
          ))}
        </div>
        <p role="status" class="tracking-said">
          {this.probeSaid === undefined ? null : (
            <span key={this.probeSaid.serial}>{breakingText(this.probeSaid.text)}</span>
          )}
        </p>
      </section>
    );
  }

  private renderDashboard() {
    const { summary, events } = this;
    return (
      <section class="demo-section" aria-labelledby="tracking-dashboard">
        <h2 id="tracking-dashboard">Dashboard</h2>
        <p class="demo-lede">
          The library&apos;s dashboard source reads the endpoint for {DEMO_PROPERTY.name}, over the{" "}
          {RANGE_LABELS[DASHBOARD_RANGE].toLowerCase()}. Its range is fixed: events here are minutes
          old.
        </p>
        {summary.kind === "loaded" ? (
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
        ) : (
          <p class="demo-empty">
            {summary.kind === "failed" ? FAILURE_TEXT[summary.code] : "Loading the figures…"}
          </p>
        )}
        <idg-event-table
          caption="Events the endpoint holds, newest first unless sorted"
          sortable
          page={events.page}
          pageSize={EVENTS_PER_PAGE}
          total={events.answer?.total ?? 0}
          events={events.answer === undefined ? undefined : [...events.answer.events]}
          loading={events.loading}
          sortKey={events.sort?.key ?? ""}
          sortDirection={events.sort?.direction ?? "descending"}
          {...(events.error === undefined ? {} : { error: FAILURE_TEXT[events.error] })}
          onIdgPageChange={(event: CustomEvent<{ readonly page: number }>) => {
            event.preventDefault();
            if (this.session !== undefined) {
              void this.loadEvents(this.session, event.detail.page, this.events.sort);
            }
          }}
          onIdgSort={(event: CustomEvent<EventSort>) => {
            if (this.session !== undefined) {
              void this.loadEvents(this.session, 1, {
                key: event.detail.key,
                direction: event.detail.direction,
              });
            }
          }}
        />
      </section>
    );
  }

  private renderLimits() {
    return (
      <section class="demo-section" aria-labelledby="demo-limits">
        <h2 id="demo-limits">Not in this demo</h2>
        <ul class="demo-limits">
          <li>
            <strong>A real network.</strong> The endpoint is a function in this page: this
            page&apos;s policy lets it connect to nothing, so the tracker&apos;s requests and the
            dashboard&apos;s reads never leave it.
          </li>
          <li>
            <strong>Your own consent.</strong> The tracker here keeps its choice, queue and session
            in memory, so a choice made here is gone when the page is, and has no effect on this
            site.
          </li>
          <li>
            <strong>Unlimited memory.</strong> Everything the demo holds is capped. The endpoint
            holds at most {MAX_HELD_EVENTS} events and lists its newest {MAX_LOGGED_REQUESTS}{" "}
            requests. The tracker queues at most {DEMO_SETTINGS.maxQueueEvents} events or{" "}
            {DEMO_SETTINGS.maxQueueBytes} bytes, in a storage that takes at most{" "}
            {STORAGE_QUOTA_CHARACTERS} characters, and this page lists the newest {DROPS_SHOWN}{" "}
            drops. The endpoint also remembers the ids of the newest {MAX_SEEN_EVENT_IDS} events it
            has seen, so that an event sent again is held once; the real endpoint refuses every id
            it ever stored.
          </li>
          <li>
            <strong>Several tabs.</strong> The real tracker shares one queue between the tabs of a
            browser; this demo has one tab and no channel between tabs.
          </li>
          <li>
            <strong>Many properties and ranges.</strong> There is one property, and the dashboard
            shows its last 24 hours.
          </li>
          <li>
            <strong>Time passing.</strong> Nothing here is inferred from how long the page has been
            open: a request is answered after a fixed short delay, and a wait the endpoint asks for
            is the one it sent.
          </li>
        </ul>
      </section>
    );
  }

  render() {
    const { session } = this;
    const view = session?.view() ?? INITIAL_VIEW;
    return (
      <SiteShell current="/sandbox/tracking/" navigation={this.navigation}>
        <div slot="hero" class="page-hero">
          <p class="eyebrow">Sandbox</p>
          <h1 id="page-title">Tracking demo</h1>
          <p class="lede">
            Record events with the library&apos;s tracker behind its consent components, and watch
            them reach an endpoint and a dashboard that live only in this page. The{" "}
            <a href="/sandbox/brand/">brand demo</a> does the same for brand kits.
          </p>
        </div>
        <div class="demo">
          <p class="demo-script-note script-note">
            The demo needs JavaScript: the tracker and the endpoint it talks to run in your browser.
          </p>
          <div class="needs-script demo-stage">
            {this.renderNotice()}
            {this.renderIntroduction()}
            <div class="demo-run" key={this.run}>
              {this.renderConsent(session)}
              {this.renderNetwork(view)}
              {this.renderActions()}
              {this.renderQueue(view)}
              {this.renderRequests(view)}
              {this.renderDashboard()}
              {this.renderLimits()}
            </div>
          </div>
        </div>
      </SiteShell>
    );
  }
}
