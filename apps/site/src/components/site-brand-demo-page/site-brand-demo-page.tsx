import { Build, Component, Prop, State, h } from "@stencil/core";
import type { BrandTheme } from "@identgineer/brand";
import { SVG_LOGO_LIMITS } from "@identgineer/brand/edit";
import { createBrandSession, type BrandSession } from "../../sandbox/brand-demo/demo-session";
import { MAX_KITS } from "../../sandbox/brand-demo/demo-kit-store";
import { EXAMPLE_KIT } from "../../sandbox/brand-demo/example-kit";
import { INITIAL_LOOK, INITIAL_SHOWN, INITIAL_VIEW } from "../../sandbox/brand-demo/initial-state";
import {
  REGION_CONTROLS,
  lookAttributes,
  withChoice,
  type RegionLook,
} from "../../sandbox/brand-demo/region-look";
import {
  showThemeProperties,
  themeProperties,
  type Declaration,
  type ThemeProperties,
} from "../../sandbox/brand-demo/theme-properties";
import { SiteShell } from "../../shell/site-shell";

/** What a press said, in words, by a node made anew each time so the same words are heard again. */
interface Said {
  readonly serial: number;
  readonly text: string;
}

const RESTARTED = "Started again. Only the example kit is left, and the preview is as it was.";

const STEPS: readonly string[] = [
  "Change the primary colour and save the kit: the swatches, the export and the preview follow, and the contrast of every pair holds.",
  "Save a very pale primary colour: the generator moves it as far as it must, and the live guidelines (shown on request) report the adjustment.",
  "Upload an SVG logo with a script in it: the sanitiser removes the script and lists what it removed. The logo is only ever handled as an image.",
  "Choose another design, layout, UX mode and colour scheme for the preview: they change the preview alone, never this page.",
  "Open the export of the saved kit and download the theme, as a stylesheet or as design tokens.",
];

/**
 * The demonstration of the brand package: the library's editor over a kit store that lives in this
 * page, and the library's logo, swatches and export for the kit as saved. A preview of real
 * components wears the theme the package generated for it, as custom properties set through the
 * element's style object from the package's own emitter, in a design, layout, UX mode and scheme of
 * its own. Nothing leaves the page and nothing is stored. The page is drawn on the server as a new
 * session shows it (`INITIAL_VIEW`), the example theme in the page's stylesheet, so the script
 * finds what is there and nothing moves when it runs.
 */
@Component({ tag: "site-brand-demo-page" })
export class SiteBrandDemoPage {
  /** The labels the CMS gives the navigation's pages, as JSON, from the prerenderer. */
  @Prop() readonly navigation: string = "";

  /**
   * How a generated theme is read into the properties the preview wears: the package's emitter,
   * strictly. A seam for a test to give a reader that refuses a theme, which the page must meet by
   * keeping the last theme it could show and saying so.
   */
  @Prop() readonly themeReader: (theme: BrandTheme) => ThemeProperties = themeProperties;

  /** Counts what changed in the session, so the page is drawn again. */
  @State() private revision = 0;
  @State() private look: RegionLook = INITIAL_LOOK;
  /** Whether the editor shows its live guidelines, which is much of the page's work, so it is on request. */
  @State() private guidelines = false;
  /** Whether the saved kit's colours are drawn: 68 chips, which are most of the page's height and work, so on request. */
  @State() private colours = false;
  /** Whether the saved kit's export is drawn: two long listings of the theme, so on request as well. */
  @State() private exporting = false;
  @State() private restartSaid: Said | undefined;
  @State() private kitSaid: Said | undefined;

  private session: BrandSession | undefined;
  private stop: (() => void) | undefined;
  private region: HTMLElement | undefined;
  private applied: readonly Declaration[] = [];
  private spoken = 0;

  connectedCallback(): void {
    if (!Build.isBrowser) return;
    const session = createBrandSession({ readTheme: (theme) => this.themeReader(theme) });
    this.session = session;
    this.stop = session.subscribe(() => {
      this.revision += 1;
    });
  }

  disconnectedCallback(): void {
    this.stop?.();
    this.stop = undefined;
    this.session?.dispose();
    this.session = undefined;
    this.applied = [];
  }

  componentDidRender(): void {
    this.wearTheme();
  }

  /**
   * The saved kit's theme reaches the region as custom property values, one at a time through its
   * style object, from the package's emitter (`themeProperties` reads that and nothing else). The
   * server draws the same values from the page's stylesheet, so this changes nothing the first time.
   */
  private wearTheme(): void {
    const { region, session } = this;
    const shown = session?.shown();
    if (region === undefined || shown === undefined) return;
    const next = this.look.scheme === "dark" ? shown.properties.dark : shown.properties.light;
    showThemeProperties(region.style, this.applied, next);
    this.applied = next;
  }

  private say(text: string): Said {
    this.spoken += 1;
    return { serial: this.spoken, text };
  }

  private readonly startAgain = (): void => {
    const { session } = this;
    if (session === undefined) return;
    this.look = INITIAL_LOOK;
    this.guidelines = false;
    this.colours = false;
    this.exporting = false;
    this.kitSaid = undefined;
    this.restartSaid = this.say(RESTARTED);
    session.restart();
  };

  private readonly startNew = (): void => {
    if (this.session?.startNew() === true) this.kitSaid = this.say("Editing a new kit.");
  };

  private renderNotice() {
    return (
      <aside class="demo-notice" aria-labelledby="demo-notice-title">
        <p class="demo-notice-title" id="demo-notice-title">
          A demo
        </p>
        <p>
          Nothing you do here is sent to any server, and nothing is stored. The brand generator, the
          editor and the components are the library&apos;s own, and the store the editor saves to is
          a small program in this page. What it holds is gone when you close the page or start
          again, and this site&apos;s own appearance choice is neither read nor changed by the
          preview&apos;s controls. The browser may still fetch more of this site&apos;s own script
          files the first time it draws a part of the page.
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
          {this.restartSaid === undefined ? null : (
            <span key={this.restartSaid.serial}>{this.restartSaid.text}</span>
          )}
        </p>
      </section>
    );
  }

  private renderKits() {
    const { session } = this;
    const view = session?.view() ?? INITIAL_VIEW;
    // Read the shown kit first: a theme that could not be read is found out by that, and said below.
    session?.shown();
    const problem = session?.problem();
    return (
      <section class="demo-section" aria-labelledby="brand-kits">
        <h2 id="brand-kits">Brand kits</h2>
        <p class="demo-lede">
          The editor saves into the store of this page, which holds at most {MAX_KITS} kits (
          {view.kits.length} held). The live guidelines, when shown, follow what you type; the
          preview and the saved kit below follow what you save.
        </p>
        <ul class="brand-kits" aria-label="Kits held">
          {view.kits.map((kit) => (
            <li>
              <span class="brand-kit-name">{kit.name}</span>
              <idg-button
                size="sm"
                variant={view.editor.documentId === kit.documentId ? "secondary" : "ghost"}
                onClick={() => {
                  const started = session?.choose(kit.documentId) === true;
                  this.kitSaid = this.say(
                    `${started ? "Editing" : "Already editing"} ${kit.name}.`,
                  );
                }}
              >
                Edit
                <span class="visually-hidden"> {kit.name}</span>
                {view.editor.documentId === kit.documentId ? (
                  <span class="visually-hidden"> (editing)</span>
                ) : null}
              </idg-button>
            </li>
          ))}
        </ul>
        <idg-button variant="secondary" disabled={view.full} onClick={this.startNew}>
          New kit
        </idg-button>
        <p role="status" class="brand-said">
          {problem === undefined ? (
            this.kitSaid === undefined ? null : (
              <span key={this.kitSaid.serial}>{this.kitSaid.text}</span>
            )
          ) : (
            <span key="problem">{problem}</span>
          )}
        </p>
        <idg-button
          variant="secondary"
          onClick={() => {
            this.guidelines = !this.guidelines;
          }}
        >
          {this.guidelines ? "Hide the live guidelines" : "Show the live guidelines"}
        </idg-button>
        <idg-brand-editor
          preview={this.guidelines}
          key={`editor-${String(view.editor.run)}`}
          label="Brand kit editor"
          headingLevel={3}
          kit={session === undefined ? EXAMPLE_KIT : session.editorKit()}
          store={session?.demo.store}
          documentId={
            session === undefined ? INITIAL_VIEW.editor.documentId : view.editor.documentId
          }
          onIdgSave={(event: CustomEvent<{ readonly documentId: string }>) => {
            session?.saved(event.detail.documentId);
          }}
        />
      </section>
    );
  }

  private renderSaved() {
    const shown = this.session?.shown() ?? INITIAL_SHOWN;
    const { kit, theme } = shown;
    return (
      <section class="demo-section" aria-labelledby="brand-saved">
        <h2 id="brand-saved">The saved kit</h2>
        <div class="brand-logos">
          <idg-brand-logo logo={kit.logo} name={kit.name} variant="logo" size="lg" />
          <idg-brand-logo logo={kit.mark} name={kit.name} variant="mark" size="lg" decorative />
        </div>
        <details
          class="brand-export"
          open={this.exporting}
          onToggle={(event: Event) => {
            this.exporting = (event.currentTarget as HTMLDetailsElement).open;
          }}
        >
          <summary>Export the saved kit</summary>
          {this.exporting ? (
            <idg-brand-export theme={theme} headingLevel={3} label="Export the saved kit" />
          ) : null}
        </details>
        <details
          class="brand-colours"
          open={this.colours}
          onToggle={(event: Event) => {
            this.colours = (event.currentTarget as HTMLDetailsElement).open;
          }}
        >
          <summary>Colours of the saved kit</summary>
          {this.colours ? (
            <idg-brand-swatches theme={theme} label="Colours of the saved kit" />
          ) : null}
        </details>
      </section>
    );
  }

  private renderPreview() {
    const shown = this.session?.shown() ?? INITIAL_SHOWN;
    const { kit, theme } = shown;
    return (
      <section class="demo-section" aria-labelledby="brand-preview">
        <h2 id="brand-preview">Preview</h2>
        <p class="demo-lede">
          Real components in the theme the package generated for the saved kit. The controls change
          the look of this region alone. A layout changes the gaps and widths that the components in
          it use, which are few.
        </p>
        <div class="brand-controls">
          {REGION_CONTROLS.map((control) => (
            <idg-field label={control.label}>
              <idg-select
                value={this.look[control.key]}
                onIdgChange={(event: CustomEvent<{ readonly value: string }>) => {
                  const next = withChoice(this.look, control.key, event.detail.value);
                  if (next !== undefined) this.look = next;
                }}
              >
                {control.options.map((option) => (
                  <option value={option.value}>{option.label}</option>
                ))}
              </idg-select>
            </idg-field>
          ))}
        </div>
        <p class="brand-caption">
          Sample components; these buttons do nothing. They can still be focused, to see their focus
          styles.
        </p>
        <div
          class="brand-region"
          role="region"
          aria-label="Preview of the saved kit"
          data-theme={theme.id}
          {...lookAttributes(this.look)}
          ref={(element) => {
            this.region = element;
          }}
        >
          <idg-card heading={kit.name} headingLevel={3} variant="outlined">
            <p class="brand-tagline">{kit.tagline ?? ""}</p>
            <div class="brand-row">
              <idg-button variant="primary">Save</idg-button>
              <idg-button variant="secondary">Cancel</idg-button>
              <idg-button variant="ghost">Skip</idg-button>
              <idg-button variant="danger">Delete</idg-button>
            </div>
          </idg-card>
          <idg-alert variant="info">
            <span slot="title">A notice</span>
            This is how a message reads in the brand&apos;s colours.
          </idg-alert>
          <idg-field label="Email address">
            <idg-input type="email" placeholder="you@example.com" />
          </idg-field>
          <idg-progress label="Setup" value={60} show-value />
          <idg-stat label="Seats used" value="7 of 10" delta="2 this week" direction="up" />
          <div class="brand-row">
            <idg-badge>Neutral</idg-badge>
            <idg-badge variant="accent">Accent</idg-badge>
            <idg-badge variant="success" dot>
              Active
            </idg-badge>
            <idg-badge variant="danger">Failed</idg-badge>
          </div>
        </div>
      </section>
    );
  }

  private renderLimits() {
    return (
      <section class="demo-section" aria-labelledby="demo-limits">
        <h2 id="demo-limits">Not in this demo</h2>
        <ul class="demo-limits">
          <li>
            <strong>A real CMS.</strong> The kit store is a function in this page that does what the
            CMS&apos;s store does, so the editor saves to it as it would save there. This
            page&apos;s policy lets it connect to nothing.
          </li>
          <li>
            <strong>Keeping a kit.</strong> Nothing is written to your browser. A kit is gone when
            the page is, or when you start again.
          </li>
          <li>
            <strong>A drawn logo.</strong> The package gives a logo to the browser as an image whose
            address holds the cleaned file, and this site&apos;s policy allows images only from its
            own files, so the browser refuses to draw it and the name is shown in its place. The
            editor still cleans the file and lists what it removed.
          </li>
          <li>
            <strong>Unlimited memory.</strong> The store holds at most {MAX_KITS} kits, and a logo
            or mark is at most {SVG_LOGO_LIMITS.inputBytes / 1024} KB, the limit of the sanitiser.
          </li>
          <li>
            <strong>This site&apos;s own look.</strong> The preview has a look of its own. It never
            reads or changes the design, layout, UX mode or colour scheme of the page, or what this
            site keeps of your choice.
          </li>
        </ul>
      </section>
    );
  }

  render() {
    return (
      <SiteShell current="/sandbox/brand/" navigation={this.navigation}>
        <div slot="hero" class="page-hero">
          <p class="eyebrow">Sandbox</p>
          <h1 id="page-title">Brand demo</h1>
          <p class="lede">
            Build a brand with the library&apos;s generator and editor, and see the theme it makes
            on real components, in a store that lives only in this page.
          </p>
        </div>
        <div class="demo">
          <p class="demo-script-note script-note">
            The demo needs JavaScript: the generator, the editor and the store they save to run in
            your browser.
          </p>
          <div class="needs-script demo-stage">
            {this.renderNotice()}
            {this.renderIntroduction()}
            {this.renderKits()}
            {this.renderPreview()}
            {this.renderSaved()}
            {this.renderLimits()}
          </div>
        </div>
      </SiteShell>
    );
  }
}
