// What a Vue project writes against the wrappers, for the gate's consumer project to check against the
// tarballs: a ref typed with the element (which is not an HTMLElement for the compiler), an event
// handler typed by its detail, a string property and a boolean one, a model, and what a wrapper
// must refuse. A line that stops being an error fails the gate too (`@ts-expect-error`, and `@vue-expect-error` in a template).

/** TypeScript: the types of the props, the emit and the ref, which `h` does not check (its props are loose). */
export const VUE_USAGE = `
import { h, ref } from "vue";
import { IdgButton, IdgCheckbox, IdgDialog, IdgInput, type IdgInputProps, type IdgCheckboxProps } from "@identgineer/vue";
const input = ref<InstanceType<typeof IdgInput> | null>(null);
const element: HTMLIdgInputElement | undefined = input.value?.$el;
const spellcheck: string | undefined = element?.spellcheck;
const onIdgInput: IdgInputProps["onIdgInput"] = (event) => {
  const text: string = event.detail.value;
  const target: HTMLIdgInputElement = event.target;
  void [text, target];
};
const props: IdgInputProps = {
  spellcheck: "false",
  disabled: false,
  class: "wide",
  style: { color: "red" },
  "aria-label": "Name",
  "data-test": "name",
  modelValue: "Ada",
  "onUpdate:modelValue": (value: string) => void value,
  "onUpdate:value": (value: string) => void value,
  onIdgInput,
};
const checkbox: IdgCheckboxProps = {
  modelValue: true,
  "onUpdate:modelValue": (value: boolean) => void value,
  "onUpdate:checked": (value: boolean) => void value,
};
const emit: InstanceType<typeof IdgInput>["$emit"] = () => undefined;
emit("update:modelValue", "text");
emit("update:value", "text");
const slots: InstanceType<typeof IdgDialog>["$slots"] = { default: () => [], footer: () => [] };
const dialog = ref<InstanceType<typeof IdgDialog> | null>(null);
const opened: HTMLIdgDialogElement | undefined = dialog.value?.$el;
void opened?.showModal();
const nodes = [
  h(IdgInput, { ref: input, spellcheck: "false", onIdgInput }, { default: () => "text" }),
  h(IdgDialog, { onIdgClose: (event) => void event.detail }, { default: () => "body" }),
  h(IdgButton, { variant: "primary", onClick: () => undefined }, { default: () => "Go" }),
  h(IdgCheckbox, checkbox),
];
// @ts-expect-error spellcheck is a string, as the attribute is
const spellcheckFalse: IdgInputProps = { spellcheck: false };
// the host's own spellcheck is left to the element where the element has a spellcheck of its own
const hostSpellcheck: IdgCheckboxProps = { spellcheck: false };
// @ts-expect-error disabled is a boolean
const disabledText: IdgInputProps = { disabled: "false" };
// @ts-expect-error an element has no event it does not dispatch
const unknownEvent: IdgInputProps = { onIdgNothing: () => undefined };
// a text control's model is a string, or a number with \`v-model.number\`
const numericModel: IdgInputProps = { modelValue: 1 };
// @ts-expect-error a text control's model is not a boolean
const booleanModel: IdgInputProps = { modelValue: true };
// @ts-expect-error a checkbox's model is a boolean
const textModel: IdgCheckboxProps = { modelValue: "yes" };
// @ts-expect-error a ref of the input is not of the button
const wrongElement: HTMLIdgButtonElement | undefined = input.value?.$el;
// @ts-expect-error an element that is not an input has no event of the input
emit("idgNothing", new CustomEvent("idgNothing"));
// @ts-expect-error the update of a model carries the model's type
emit("update:modelValue", 1);
const noModel: InstanceType<typeof IdgButton>["$emit"] = () => undefined;
// @ts-expect-error an element without a model has no update of one
noModel("update:modelValue", "x");
void [spellcheck, props, slots, nodes, spellcheckFalse, hostSpellcheck, disabledText, unknownEvent, numericModel, booleanModel, textModel, wrongElement];
`;

/** A single-file component, checked with its template, strictly. */
export const VUE_COMPONENT_USAGE = `<script setup lang="ts">
import { ref } from "vue";
import { IdgButton, IdgCheckbox, IdgDialog, IdgInput, IdgSelect, IdgToastRegion, toast } from "@identgineer/vue";

const text = ref("");
const amount = ref<number | string>("");
const count = ref(0);
const agreed = ref(false);
const dialog = ref<InstanceType<typeof IdgDialog> | null>(null);
const heard = ref("");
function show(): void {
  dialog.value?.$el.showModal();
  toast({ title: "Opened", variant: "success" });
}
</script>

<template>
  <IdgInput
    v-model="text"
    spellcheck="false"
    :disabled="false"
    class="wide"
    aria-label="Name"
    data-testid="name"
    @idg-input="(event) => (heard = event.detail.value.toUpperCase())"
  >
    <template #end>x</template>
  </IdgInput>
  <IdgInput v-model:value="text" />
  <IdgInput v-model.trim="text" />
  <IdgInput v-model.number="amount" />
  <IdgInput v-model.lazy.trim="text" />
  <IdgInput v-model:value.trim="text" />
  <IdgCheckbox v-model="agreed" />
  <IdgCheckbox v-model:checked="agreed" @idg-change="(event) => (agreed = event.detail.checked)" />
  <IdgSelect v-model="text"><option value="a">a</option></IdgSelect>
  <IdgDialog ref="dialog" heading="A dialog" :dismissible="false" @idg-close="(event) => (heard = event.detail.reason)">
    <p>body</p>
  </IdgDialog>
  <IdgButton disabled @click="show">Open</IdgButton>
  <IdgToastRegion />
  <p>{{ heard }}</p>
  <!-- @vue-expect-error spellcheck is a string -->
  <IdgInput :spellcheck="false" />
  <!-- @vue-expect-error disabled is a boolean -->
  <IdgInput :disabled="'false'" />
  <!-- @vue-expect-error an input gives its model text, not a number, without .number -->
  <IdgInput v-model="count" />
  <!-- @vue-expect-error a checkbox's model is a boolean -->
  <IdgCheckbox v-model="text" />
  <!-- @vue-expect-error an element has no event it does not dispatch -->
  <IdgInput @idg-nothing="() => undefined" />
  <!-- @vue-expect-error an element without a model has no v-model -->
  <IdgButton v-model="text" />
</template>
`;
