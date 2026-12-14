// Server-renders a few wrappers in the browser, puts the markup in the page as a server's would be,
// and hydrates it: React reports a mismatch with the server's markup in a development build only, so
// this page is part of the development build the smoke test serves under /dev/ (vite.config.ts).
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { IdgButton, IdgCheckbox, IdgInput } from "@identgineer/react";
import "./styles.css";

function Form() {
  return (
    <form>
      <IdgInput id="h-input" name="who" value="Ada" className="wide" spellcheck="false" />
      <IdgCheckbox id="h-check" name="ok" checked={false}>
        Agree
      </IdgCheckbox>
      <IdgButton id="h-button" disabled={false} aria-label="Go">
        Go
      </IdgButton>
    </form>
  );
}

const container = document.getElementById("root");
if (container === null) throw new Error("hydrate.html has no #root");
// Trusted Types refuse a string for innerHTML: a policy of this page's own makes it the server's markup.
interface TrustedTypes {
  createPolicy(
    name: string,
    rules: { createHTML(html: string): string },
  ): { createHTML(html: string): string };
}
const { trustedTypes } = window as unknown as { trustedTypes?: TrustedTypes };
const policy = trustedTypes?.createPolicy("server-markup", { createHTML: (html) => html });
// A server has no `document`, and the wrappers then use an effect that suits it. This page renders in a
// browser, which has one, and React 18 says so once for each wrapper: that message alone is left out.
const report = console.error.bind(console);
console.error = (...args: unknown[]) => {
  if (!String(args[0]).includes("useLayoutEffect does nothing on the server")) report(...args);
};
const markup = renderToString(<Form />);
console.error = report;
container.innerHTML = policy?.createHTML(markup) ?? markup;
document.title = `${document.title} (server markup in place)`;
hydrateRoot(container, <Form />);
