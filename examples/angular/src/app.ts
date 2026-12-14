import {
  ChangeDetectionStrategy,
  Component,
  computed,
  createComponent,
  DestroyRef,
  EnvironmentInjector,
  inject,
  signal,
  viewChild,
  type ElementRef,
} from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import {
  FormControl,
  FormGroup,
  FormsModule,
  ReactiveFormsModule,
  TouchedChangeEvent,
} from "@angular/forms";
import {
  IdgAccordionItem,
  IdgAlert,
  IdgButton,
  IdgCheckbox,
  IdgDialog,
  IdgField,
  IdgInput,
  IdgProgress,
  IdgRadio,
  IdgRadioGroup,
  IdgSelect,
  IdgSwitch,
  IdgTextarea,
  IdgToastRegion,
  toast,
} from "@identgineer/angular";
import { IdgValueAccessor } from "@identgineer/angular/forms";
import { DESIGN_IDS, LAYOUT_IDS, THEME_IDS, UX_MODE_IDS } from "@identgineer/tokens";
import { applyVariations } from "@identgineer/variations";
import { filter, map } from "rxjs";

const PLANS = ["free", "team"] as const;
const TOPICS = ["question", "idea", "bug"] as const;

/** Narrows what a control reports (a string) to the one of the ids it was offered. */
function pick<Id extends string>(ids: readonly Id[], value: string): Id | undefined {
  return ids.find((id) => id === value);
}

/** Shows what is projected into it only once asked: until then, the projected elements are out of the document. */
@Component({
  selector: "app-reveal",
  imports: [IdgButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <idg-button id="reveal" type="button" (click)="shown.set(true)">Show the progress</idg-button>
    @if (shown()) {
      <ng-content />
    }
  `,
})
class Reveal {
  protected readonly shown = signal(false);
}

/** A component the page creates from code, and checks before it attaches it. */
@Component({
  selector: "app-created-item",
  imports: [IdgAccordionItem],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <idg-accordion-item id="created-item" heading="Created" [open]="true">
      Made by createComponent, and checked before it was attached.
    </idg-accordion-item>
  `,
})
class CreatedItem {}

@Component({
  selector: "app-root",
  imports: [
    FormsModule,
    ReactiveFormsModule,
    IdgAlert,
    IdgButton,
    IdgCheckbox,
    IdgDialog,
    IdgField,
    IdgInput,
    IdgProgress,
    IdgRadio,
    IdgRadioGroup,
    IdgSelect,
    IdgSwitch,
    IdgTextarea,
    IdgToastRegion,
    IdgValueAccessor,
    Reveal,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main>
      <h1>Contact</h1>
      <p id="greeting">Hello, {{ name() === "" ? "stranger" : name() }}</p>
      <section aria-label="Variations" class="variations">
        <idg-field label="Theme">
          <idg-select id="theme" name="theme" (idgChange)="applyTheme($event.detail.value)">
            @for (id of themes; track id) {
              <option [value]="id">{{ id }}</option>
            }
          </idg-select>
        </idg-field>
        <idg-field label="Design">
          <idg-select id="design" name="design" (idgChange)="applyDesign($event.detail.value)">
            @for (id of designs; track id) {
              <option [value]="id">{{ id }}</option>
            }
          </idg-select>
        </idg-field>
        <idg-field label="Layout">
          <idg-select id="layout" name="layout" (idgChange)="applyLayout($event.detail.value)">
            @for (id of layouts; track id) {
              <option [value]="id">{{ id }}</option>
            }
          </idg-select>
        </idg-field>
        <idg-field label="UX mode">
          <idg-select id="ux" name="ux" (idgChange)="applyUx($event.detail.value)">
            @for (id of uxModes; track id) {
              <option [value]="id">{{ id }}</option>
            }
          </idg-select>
        </idg-field>
      </section>
      <form aria-label="Contact form" (ngSubmit)="submit()">
        <section>
          <idg-field label="Name" hint="Your name, as you would sign it.">
            <idg-input
              id="name"
              name="name"
              autocomplete="name"
              spellcheck="false"
              required
              [(ngModel)]="name"
            />
          </idg-field>
          <idg-field label="Topic">
            <idg-select id="topic" name="topic" [(ngModel)]="topic">
              @for (id of topics; track id) {
                <option [value]="id">{{ id }}</option>
              }
            </idg-select>
          </idg-field>
          <idg-field label="Message">
            <idg-textarea
              id="message"
              name="message"
              spellcheck="false"
              [rows]="4"
              [(ngModel)]="message"
            />
          </idg-field>
          <p id="message-echo">Message: {{ message().length }} characters</p>
          <idg-radio-group id="plan" name="plan" accessibleLabel="Plan" [(ngModel)]="plan">
            @for (id of plans; track id) {
              <idg-radio [value]="id">{{ id }}</idg-radio>
            }
          </idg-radio-group>
          <idg-checkbox id="agree" name="agree" [(ngModel)]="agreed">
            I agree to be contacted
          </idg-checkbox>
          <div class="row">
            <idg-button
              id="send"
              type="submit"
              variant="primary"
              [disabled]="!agreed() || name() === ''"
            >
              Send
            </idg-button>
            <idg-button id="open-dialog" type="button" [disabled]="false" (click)="openDialog()">
              Open a dialog
            </idg-button>
            <idg-button id="hide-hint" type="button" (click)="showHint.set(false)">
              Remove the hint
            </idg-button>
            <idg-button id="reset" type="button" (click)="reset()">Reset the form</idg-button>
          </div>
        </section>
      </form>
      <section aria-label="Account">
        <!-- A reactive form: the switch and the input are form controls of a group. -->
        <form id="account" [formGroup]="account">
          <idg-field label="Nickname">
            <idg-input id="nickname" spellcheck="false" formControlName="nickname" />
          </idg-field>
          <idg-switch id="alerts" formControlName="alerts">Alerts by email</idg-switch>
        </form>
        <p id="account-echo">{{ accountText() }}</p>
        <p id="nickname-touched">Nickname {{ nicknameTouched() ? "touched" : "not touched" }}</p>
        <div class="row">
          <idg-button id="toggle-account" type="button" (click)="toggleAccount()">
            {{ accountDisabled() ? "Enable" : "Disable" }} the account
          </idg-button>
          <idg-button id="fill-account" type="button" (click)="fillAccount()">
            Fill the account
          </idg-button>
        </div>
      </section>
      <section aria-label="Newsletter">
        <!-- The form is empty: its control and its button are elsewhere, and name it with form. -->
        <form id="newsletter" #newsletter (ngSubmit)="subscribe(newsletter)"></form>
        <idg-field label="Email for the newsletter">
          <idg-input id="email" name="email" form="newsletter" type="email" />
        </idg-field>
        <div class="row">
          <idg-button id="subscribe" type="submit" form="newsletter">Subscribe</idg-button>
        </div>
        <p id="subscribed">Subscribed: {{ subscribed() }}</p>
      </section>
      @if (showHint()) {
        <idg-alert id="hint" variant="info" (idgDismiss)="dismissals.set(dismissals() + 1)">
          The form is made of Angular directives that set properties on the elements.
        </idg-alert>
      }
      @if (sent(); as text) {
        <idg-alert id="sent" variant="success">{{ text }}</idg-alert>
      }
      <idg-dialog
        id="dialog"
        heading="A dialog"
        [dismissible]="false"
        (idgClose)="dialogResult.set('closed: ' + $event.detail.reason)"
      >
        <p>It cannot be dismissed with Escape or the backdrop.</p>
        <form slot="footer" method="dialog" ngNoForm>
          <idg-button type="submit" variant="primary">Done</idg-button>
        </form>
      </idg-dialog>
      <section aria-label="Note">
        <idg-button id="show-note" type="button" (click)="showNote.set(true)">
          Show the note
        </idg-button>
        @if (showNote()) {
          <!-- Markup from a string: Angular sanitises it, and sets it through its Trusted Types policy. -->
          <p id="note" [innerHTML]="note"></p>
        }
      </section>
      <section aria-label="Elements written before they are in the document">
        <app-reveal>
          <idg-progress id="projected-progress" label="Upload" [value]="40" [max]="80" />
        </app-reveal>
        <idg-button id="create-item" type="button" (click)="createItem()">
          Create an accordion item
        </idg-button>
        <div #createdSlot></div>
      </section>
      <p id="dialog-result">{{ dialogResult() }}</p>
      <p id="dismissals">Dismissals: {{ dismissals() }}</p>
      <idg-toast-region />
    </main>
  `,
})
export class App {
  protected readonly themes = THEME_IDS;
  protected readonly designs = DESIGN_IDS;
  protected readonly layouts = LAYOUT_IDS;
  protected readonly uxModes = UX_MODE_IDS;
  protected readonly topics = TOPICS;
  protected readonly plans = PLANS;
  protected readonly note = "A <b>bold</b> note.";

  protected readonly name = signal("");
  protected readonly message = signal("");
  protected readonly topic = signal<string>(TOPICS[0]);
  protected readonly plan = signal<string>(PLANS[0]);
  protected readonly agreed = signal(false);
  protected readonly sent = signal<string | undefined>(undefined);
  protected readonly dialogResult = signal("not opened");
  protected readonly subscribed = signal("nobody yet");
  protected readonly showHint = signal(true);
  protected readonly showNote = signal(false);
  protected readonly dismissals = signal(0);
  protected readonly accountDisabled = signal(false);
  private readonly dialog = viewChild.required(IdgDialog);
  private readonly createdSlot = viewChild.required<ElementRef<HTMLElement>>("createdSlot");
  private readonly environment = inject(EnvironmentInjector);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly account = new FormGroup({
    nickname: new FormControl("", { nonNullable: true }),
    alerts: new FormControl(false, { nonNullable: true }),
  });
  private readonly accountValue = toSignal(this.account.valueChanges, {
    initialValue: this.account.getRawValue(),
  });
  protected readonly accountText = computed(() => {
    const { nickname = "", alerts = false } = this.accountValue();
    return `Account: ${nickname === "" ? "no nickname" : nickname}, alerts ${alerts ? "on" : "off"}`;
  });
  protected readonly nicknameTouched = toSignal(
    this.account.controls.nickname.events.pipe(
      filter((event) => event instanceof TouchedChangeEvent),
      map((event) => event.touched),
    ),
    { initialValue: false },
  );

  protected applyTheme(value: string): void {
    const theme = pick(THEME_IDS, value);
    if (theme !== undefined) applyVariations({ theme });
  }

  protected applyDesign(value: string): void {
    const design = pick(DESIGN_IDS, value);
    if (design !== undefined) applyVariations({ design });
  }

  protected applyLayout(value: string): void {
    const layout = pick(LAYOUT_IDS, value);
    if (layout !== undefined) applyVariations({ layout });
  }

  protected applyUx(value: string): void {
    const ux = pick(UX_MODE_IDS, value);
    if (ux !== undefined) applyVariations({ ux });
  }

  protected submit(): void {
    this.sent.set(`Sent by ${this.name()} about a ${this.topic()} on the ${this.plan()} plan.`);
    toast({ title: "Sent", description: `Thank you, ${this.name()}.`, variant: "success" });
  }

  protected reset(): void {
    this.name.set("");
    this.message.set("");
    this.topic.set(TOPICS[0]);
    this.plan.set(PLANS[0]);
    this.agreed.set(false);
  }

  protected openDialog(): void {
    void this.dialog().element.showModal();
  }

  protected createItem(): void {
    const created = createComponent(CreatedItem, { environmentInjector: this.environment });
    // Checked first, so its element is written while it is out of the document, then attached.
    created.changeDetectorRef.detectChanges();
    this.createdSlot().nativeElement.append(created.location.nativeElement as HTMLElement);
    this.destroyRef.onDestroy(() => {
      created.destroy();
    });
  }

  protected toggleAccount(): void {
    if (this.account.disabled) this.account.enable();
    else this.account.disable();
    this.accountDisabled.set(this.account.disabled);
  }

  protected fillAccount(): void {
    this.account.setValue({ nickname: "Ada", alerts: true });
  }

  protected subscribe(form: HTMLFormElement): void {
    const email = new FormData(form).get("email");
    this.subscribed.set(typeof email === "string" ? email : "nothing sent");
  }
}
