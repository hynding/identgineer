import { useRef, useState, type FormEvent } from "react";
import {
  IdgAlert,
  IdgButton,
  IdgCheckbox,
  IdgDialog,
  IdgField,
  IdgInput,
  IdgRadio,
  IdgRadioGroup,
  IdgSelect,
  IdgTextarea,
  IdgToastRegion,
} from "@identgineer/react";
import { toast } from "@identgineer/components/custom-elements";
import { defineCustomElement as defineToast } from "@identgineer/components/custom-elements/idg-toast";
import { DESIGN_IDS, LAYOUT_IDS, THEME_IDS, UX_MODE_IDS } from "@identgineer/tokens";
import { applyVariations } from "@identgineer/variations";

// toast() makes its <idg-toast> from script, so no wrapper of the page names that element: it is
// defined here, through the per-element entry the wrappers are built on.
defineToast();

const PLANS = ["free", "team"] as const;
const TOPICS = ["question", "idea", "bug"] as const;

/** Narrows what a control reports (a string) to the one of the ids it was offered. */
function pick<Id extends string>(ids: readonly Id[], value: string): Id | undefined {
  return ids.find((id) => id === value);
}

function VariationBar() {
  const [theme, setTheme] = useState<string>(THEME_IDS[0]);
  const [design, setDesign] = useState<string>(DESIGN_IDS[0]);
  const [layout, setLayout] = useState<string>(LAYOUT_IDS[0]);
  const [ux, setUx] = useState<string>(UX_MODE_IDS[0]);
  return (
    <section aria-label="Variations" className="variations">
      <IdgField label="Theme">
        <IdgSelect
          id="theme"
          name="theme"
          value={theme}
          onIdgChange={(event) => {
            setTheme(event.detail.value);
            const id = pick(THEME_IDS, event.detail.value);
            if (id !== undefined) applyVariations({ theme: id });
          }}
        >
          {THEME_IDS.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </IdgSelect>
      </IdgField>
      <IdgField label="Design">
        <IdgSelect
          id="design"
          name="design"
          value={design}
          onIdgChange={(event) => {
            setDesign(event.detail.value);
            const id = pick(DESIGN_IDS, event.detail.value);
            if (id !== undefined) applyVariations({ design: id });
          }}
        >
          {DESIGN_IDS.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </IdgSelect>
      </IdgField>
      <IdgField label="Layout">
        <IdgSelect
          id="layout"
          name="layout"
          value={layout}
          onIdgChange={(event) => {
            setLayout(event.detail.value);
            const id = pick(LAYOUT_IDS, event.detail.value);
            if (id !== undefined) applyVariations({ layout: id });
          }}
        >
          {LAYOUT_IDS.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </IdgSelect>
      </IdgField>
      <IdgField label="UX mode">
        <IdgSelect
          id="ux"
          name="ux"
          value={ux}
          onIdgChange={(event) => {
            setUx(event.detail.value);
            const id = pick(UX_MODE_IDS, event.detail.value);
            if (id !== undefined) applyVariations({ ux: id });
          }}
        >
          {UX_MODE_IDS.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </IdgSelect>
      </IdgField>
    </section>
  );
}

export function App() {
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [topic, setTopic] = useState<string>(TOPICS[0]);
  const [plan, setPlan] = useState<string>(PLANS[0]);
  const [agreed, setAgreed] = useState(false);
  const [sent, setSent] = useState<string | undefined>(undefined);
  const [dialogResult, setDialogResult] = useState("not opened");
  const [subscribed, setSubscribed] = useState("nobody yet");
  const [showHint, setShowHint] = useState(true);
  const [dismissals, setDismissals] = useState(0);
  const dialog = useRef<HTMLIdgDialogElement>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSent(`Sent by ${name} about a ${topic} on the ${plan} plan.`);
    toast({ title: "Sent", description: `Thank you, ${name}.`, variant: "success" });
  }

  function subscribe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get("email");
    setSubscribed(typeof email === "string" ? email : "nothing sent");
  }

  return (
    <main>
      <h1>Contact</h1>
      <p id="greeting">Hello, {name === "" ? "stranger" : name}</p>
      <VariationBar />
      <form onSubmit={submit} aria-label="Contact form">
        <section>
          <IdgField label="Name" hint="Your name, as you would sign it.">
            <IdgInput
              id="name"
              name="name"
              value={name}
              autocomplete="name"
              spellcheck="false"
              required
              onIdgInput={(event) => {
                setName(event.detail.value);
              }}
            />
          </IdgField>
          <IdgField label="Topic">
            <IdgSelect
              id="topic"
              name="topic"
              value={topic}
              onIdgChange={(event) => {
                setTopic(event.detail.value);
              }}
            >
              {TOPICS.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </IdgSelect>
          </IdgField>
          <IdgField label="Message">
            <IdgTextarea
              id="message"
              name="message"
              value={message}
              spellcheck="false"
              rows={4}
              onIdgInput={(event) => {
                setMessage(event.detail.value);
              }}
            />
          </IdgField>
          <IdgRadioGroup
            id="plan"
            name="plan"
            accessibleLabel="Plan"
            value={plan}
            onIdgChange={(event) => {
              setPlan(event.detail.value);
            }}
          >
            {PLANS.map((id) => (
              <IdgRadio key={id} value={id}>
                {id}
              </IdgRadio>
            ))}
          </IdgRadioGroup>
          <IdgCheckbox
            id="agree"
            name="agree"
            checked={agreed}
            onIdgChange={(event) => {
              setAgreed(event.detail.checked);
            }}
          >
            I agree to be contacted
          </IdgCheckbox>
          <div className="row">
            <IdgButton id="send" type="submit" variant="primary" disabled={!agreed || name === ""}>
              Send
            </IdgButton>
            <IdgButton
              id="open-dialog"
              type="button"
              disabled={false}
              onClick={() => void dialog.current?.showModal()}
            >
              Open a dialog
            </IdgButton>
            <IdgButton
              id="hide-hint"
              type="button"
              onClick={() => {
                setShowHint(false);
              }}
            >
              Remove the hint
            </IdgButton>
          </div>
        </section>
      </form>
      <section aria-label="Newsletter">
        {/* The form is empty: its control and its button are elsewhere, and name it with `form`. */}
        <form id="newsletter" onSubmit={subscribe} />
        <IdgField label="Email for the newsletter">
          <IdgInput id="email" name="email" form="newsletter" type="email" />
        </IdgField>
        <div className="row">
          <IdgButton id="subscribe" type="submit" form="newsletter">
            Subscribe
          </IdgButton>
        </div>
        <p id="subscribed">Subscribed: {subscribed}</p>
      </section>
      {showHint ? (
        <IdgAlert
          id="hint"
          variant="info"
          onIdgDismiss={() => {
            setDismissals((count) => count + 1);
          }}
        >
          The form is made of React components that set properties on the elements.
        </IdgAlert>
      ) : null}
      {sent === undefined ? null : (
        <IdgAlert id="sent" variant="success">
          {sent}
        </IdgAlert>
      )}
      <IdgDialog
        id="dialog"
        ref={dialog}
        heading="A dialog"
        dismissible={false}
        onIdgClose={(event) => {
          setDialogResult(`closed: ${event.detail.reason}`);
        }}
      >
        <p>It cannot be dismissed with Escape or the backdrop.</p>
        <form method="dialog" slot="footer">
          <IdgButton type="submit" variant="primary">
            Done
          </IdgButton>
        </form>
      </IdgDialog>
      <p id="dialog-result">{dialogResult}</p>
      <p id="dismissals">Dismissals: {dismissals}</p>
      <IdgToastRegion />
    </main>
  );
}
