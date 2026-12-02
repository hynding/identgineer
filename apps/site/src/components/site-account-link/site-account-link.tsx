import { Build, Component, Host, State, h } from "@stencil/core";
import { pageBackend } from "../../account/page-backend";
import { pageIdentity, restoreSession } from "../../account/session";

const SIGN_IN = "/account/sign-in/";
const ACCOUNT = "/account/";

/**
 * The account's link in the shell's actions: named "Sign in" while nobody is known to be signed in,
 * and "Account" once someone is. It is drawn as its icon alone, its name out of sight, so it is as
 * wide whichever it says: the prerendered page, which cannot know, and the page once the session is
 * known are laid out alike, and nothing moves when it changes. It is drawn as the shell's other
 * action is (see the shell), its name in a tooltip that follows it.
 */
@Component({ tag: "site-account-link" })
export class SiteAccountLink {
  @State() private signedIn = false;

  private unsubscribe: (() => void) | undefined;

  connectedCallback(): void {
    if (!Build.isBrowser) return;
    const backend = pageBackend();
    if (backend === undefined) return;
    const client = pageIdentity(backend);
    this.unsubscribe = client.subscribe((state) => {
      this.signedIn = state.status === "signed-in";
    });
    this.signedIn = client.getState().status === "signed-in";
    void restoreSession(client);
  }

  disconnectedCallback(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  render() {
    const signedIn = this.signedIn;
    const name = signedIn ? "Account" : "Sign in";
    return (
      <Host>
        <idg-tooltip class="shell-tooltip" text={name} placement="bottom-end" repeats-name>
          <idg-button
            class="shell-action"
            variant="secondary"
            size="sm"
            href={signedIn ? ACCOUNT : SIGN_IN}
          >
            <idg-icon slot="start" name="user" />
            <span class="visually-hidden">{name}</span>
          </idg-button>
        </idg-tooltip>
      </Host>
    );
  }
}
