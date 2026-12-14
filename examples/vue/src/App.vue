<script setup lang="ts">
import { ref } from "vue";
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
  toast,
} from "@identgineer/vue";
import { DESIGN_IDS, LAYOUT_IDS, THEME_IDS, UX_MODE_IDS } from "@identgineer/tokens";
import { applyVariations } from "@identgineer/variations";

const PLANS = ["free", "team"] as const;
const TOPICS = ["question", "idea", "bug"] as const;

/** Narrows what a control reports (a string) to the one of the ids it was offered. */
function pick<Id extends string>(ids: readonly Id[], value: string): Id | undefined {
  return ids.find((id) => id === value);
}

const theme = ref<string>(THEME_IDS[0]);
const design = ref<string>(DESIGN_IDS[0]);
const layout = ref<string>(LAYOUT_IDS[0]);
const ux = ref<string>(UX_MODE_IDS[0]);

const name = ref("");
const message = ref("");
const topic = ref<string>(TOPICS[0]);
const plan = ref<string>(PLANS[0]);
const agreed = ref(false);
const sent = ref<string | undefined>(undefined);
const dialogResult = ref("not opened");
const subscribed = ref("nobody yet");
const showNotes = ref(false);
const trimmed = ref("");
const amount = ref<number | string>("");
const committed = ref("");
const showHint = ref(true);
const dismissals = ref(0);
const dialog = ref<InstanceType<typeof IdgDialog> | null>(null);

function submit(): void {
  sent.value = `Sent by ${name.value} about a ${topic.value} on the ${plan.value} plan.`;
  toast({ title: "Sent", description: `Thank you, ${name.value}.`, variant: "success" });
}

function reset(): void {
  name.value = "";
  message.value = "";
  topic.value = TOPICS[0];
  plan.value = PLANS[0];
  agreed.value = false;
}

function subscribe(event: Event): void {
  const form = event.target;
  const email = form instanceof HTMLFormElement ? new FormData(form).get("email") : null;
  subscribed.value = typeof email === "string" ? email : "nothing sent";
}
</script>

<template>
  <main>
    <h1>Contact</h1>
    <p id="greeting">Hello, {{ name === "" ? "stranger" : name }}</p>
    <section aria-label="Variations" class="variations">
      <IdgField label="Theme">
        <IdgSelect
          id="theme"
          v-model="theme"
          name="theme"
          @idg-change="
            (event) => {
              const id = pick(THEME_IDS, event.detail.value);
              if (id !== undefined) applyVariations({ theme: id });
            }
          "
        >
          <option v-for="id in THEME_IDS" :key="id" :value="id">{{ id }}</option>
        </IdgSelect>
      </IdgField>
      <IdgField label="Design">
        <IdgSelect
          id="design"
          v-model="design"
          name="design"
          @idg-change="
            (event) => {
              const id = pick(DESIGN_IDS, event.detail.value);
              if (id !== undefined) applyVariations({ design: id });
            }
          "
        >
          <option v-for="id in DESIGN_IDS" :key="id" :value="id">{{ id }}</option>
        </IdgSelect>
      </IdgField>
      <IdgField label="Layout">
        <IdgSelect
          id="layout"
          v-model="layout"
          name="layout"
          @idg-change="
            (event) => {
              const id = pick(LAYOUT_IDS, event.detail.value);
              if (id !== undefined) applyVariations({ layout: id });
            }
          "
        >
          <option v-for="id in LAYOUT_IDS" :key="id" :value="id">{{ id }}</option>
        </IdgSelect>
      </IdgField>
      <IdgField label="UX mode">
        <IdgSelect
          id="ux"
          v-model="ux"
          name="ux"
          @idg-change="
            (event) => {
              const id = pick(UX_MODE_IDS, event.detail.value);
              if (id !== undefined) applyVariations({ ux: id });
            }
          "
        >
          <option v-for="id in UX_MODE_IDS" :key="id" :value="id">{{ id }}</option>
        </IdgSelect>
      </IdgField>
    </section>
    <form aria-label="Contact form" @submit.prevent="submit">
      <section>
        <IdgField label="Name" hint="Your name, as you would sign it.">
          <IdgInput
            id="name"
            v-model="name"
            name="name"
            autocomplete="name"
            spellcheck="false"
            required
          />
        </IdgField>
        <IdgField label="Topic">
          <IdgSelect id="topic" v-model="topic" name="topic">
            <option v-for="id in TOPICS" :key="id" :value="id">{{ id }}</option>
          </IdgSelect>
        </IdgField>
        <IdgField label="Message">
          <IdgTextarea id="message" v-model="message" name="message" spellcheck="false" :rows="4" />
        </IdgField>
        <p id="message-echo">Message: {{ message.length }} characters</p>
        <IdgRadioGroup id="plan" v-model="plan" name="plan" accessible-label="Plan">
          <IdgRadio v-for="id in PLANS" :key="id" :value="id">{{ id }}</IdgRadio>
        </IdgRadioGroup>
        <IdgCheckbox id="agree" v-model="agreed" name="agree">I agree to be contacted</IdgCheckbox>
        <div class="row">
          <IdgButton id="send" type="submit" variant="primary" :disabled="!agreed || name === ''">
            Send
          </IdgButton>
          <IdgButton
            id="open-dialog"
            type="button"
            :disabled="false"
            @click="dialog?.$el.showModal()"
          >
            Open a dialog
          </IdgButton>
          <IdgButton id="hide-hint" type="button" @click="showHint = false">
            Remove the hint
          </IdgButton>
          <IdgButton id="reset" type="button" @click="reset">Reset the form</IdgButton>
        </div>
      </section>
    </form>
    <section aria-label="Newsletter">
      <!-- The form is empty: its control and its button are elsewhere, and name it with `form`. -->
      <form id="newsletter" @submit.prevent="subscribe" />
      <IdgField label="Email for the newsletter">
        <IdgInput id="email" name="email" form="newsletter" type="email" />
      </IdgField>
      <div class="row">
        <IdgButton id="subscribe" type="submit" form="newsletter">Subscribe</IdgButton>
      </div>
      <p id="subscribed">Subscribed: {{ subscribed }}</p>
    </section>
    <IdgAlert v-if="showHint" id="hint" variant="info" @idg-dismiss="dismissals += 1">
      The form is made of Vue components that set properties on the elements.
    </IdgAlert>
    <IdgAlert v-if="sent !== undefined" id="sent" variant="success">{{ sent }}</IdgAlert>
    <IdgDialog
      id="dialog"
      ref="dialog"
      heading="A dialog"
      :dismissible="false"
      @idg-close="(event) => (dialogResult = `closed: ${event.detail.reason}`)"
    >
      <p>It cannot be dismissed with Escape or the backdrop.</p>
      <template #footer>
        <form method="dialog">
          <IdgButton type="submit" variant="primary">Done</IdgButton>
        </form>
      </template>
    </IdgDialog>
    <section aria-label="Modifiers of v-model">
      <IdgField label="Trimmed"><IdgInput id="trimmed" v-model.trim="trimmed" /></IdgField>
      <p id="trimmed-echo">{{ JSON.stringify(trimmed) }}</p>
      <IdgField label="Amount"><IdgInput id="amount" v-model.number="amount" /></IdgField>
      <p id="amount-echo">{{ JSON.stringify(amount) }}</p>
      <IdgField label="Committed"><IdgInput id="committed" v-model.lazy="committed" /></IdgField>
      <p id="committed-echo">{{ JSON.stringify(committed) }}</p>
    </section>
    <section aria-label="Notes">
      <IdgButton id="show-notes" type="button" @click="showNotes = true">Show the notes</IdgButton>
      <!-- A long run of static elements (20 or more): Vue builds it from one string, set with innerHTML. -->
      <ul v-if="showNotes" id="notes">
        <li><span>Note 1</span></li>
        <li><span>Note 2</span></li>
        <li><span>Note 3</span></li>
        <li><span>Note 4</span></li>
        <li><span>Note 5</span></li>
        <li><span>Note 6</span></li>
        <li><span>Note 7</span></li>
        <li><span>Note 8</span></li>
        <li><span>Note 9</span></li>
        <li><span>Note 10</span></li>
        <li><span>Note 11</span></li>
        <li><span>Note 12</span></li>
        <li><span>Note 13</span></li>
        <li><span>Note 14</span></li>
        <li><span>Note 15</span></li>
        <li><span>Note 16</span></li>
        <li><span>Note 17</span></li>
        <li><span>Note 18</span></li>
        <li><span>Note 19</span></li>
        <li><span>Note 20</span></li>
        <li><span>Note 21</span></li>
        <li><span>Note 22</span></li>
        <li><span>Note 23</span></li>
        <li><span>Note 24</span></li>
      </ul>
    </section>
    <p id="dialog-result">{{ dialogResult }}</p>
    <p id="dismissals">Dismissals: {{ dismissals }}</p>
    <IdgToastRegion />
  </main>
</template>
