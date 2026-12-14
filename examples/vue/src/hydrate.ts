// Server-renders a few wrappers in the browser, puts the markup in the page as a server's would be,
// and hydrates it: Vue reports a mismatch with the server's markup in a development build only, so
// this page is part of the development build the smoke test serves under /dev/ (vite.config.ts).
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { IdgButton, IdgCheckbox, IdgInput } from "@identgineer/vue";
import "./styles.css";

function form() {
  return h("form", [
    h(IdgInput, { id: "h-input", modelValue: "Ada", class: "wide", spellcheck: "false" }),
    h(IdgCheckbox, { id: "h-check", modelValue: false }, { default: () => "Agree" }),
    h(IdgButton, { id: "h-button", disabled: false, "aria-label": "Go" }, { default: () => "Go" }),
  ]);
}

const container = document.getElementById("app");
if (container === null) throw new Error("hydrate.html has no #app");
// Trusted Types refuse a string for innerHTML: a policy of this page's own makes it the server's markup.
interface TrustedTypes {
  createPolicy(
    name: string,
    rules: { createHTML(html: string): string },
  ): { createHTML(html: string): string };
}
const { trustedTypes } = window as unknown as { trustedTypes?: TrustedTypes };
const policy = trustedTypes?.createPolicy("server-markup", { createHTML: (html) => html });
const markup = await renderToString(createSSRApp({ render: form }));
container.innerHTML = policy?.createHTML(markup) ?? markup;
document.title = `${document.title} (server markup in place)`;
createSSRApp({ render: form }).mount(container);
