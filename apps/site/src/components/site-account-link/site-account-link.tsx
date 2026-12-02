import { Build, Component, Host, State, h } from "@stencil/core";
import { pageBackend } from "../../account/page-backend";
import { pageIdentity, restoreSession } from "../../account/session";

const SIGN_IN = "/account/sign-in/";
const ACCOUNT = "/account/";

/**
 * The account's link in the shell's actions: "Sign in" while nobody is known to be signed in, and
 * "Account" once someone is. The word it does not say is drawn under it, hidden and of no height,
 * so the link is as wide as the longer whichever it says: the prerendered page, which cannot know, and the
 * page once the session is known are laid out alike, and nothing moves when it changes.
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
    return (
      <Host>
        <idg-button variant="secondary" size="sm" href={signedIn ? ACCOUNT : SIGN_IN}>
          <idg-icon slot="start" name="user" />
          <span class="account-link-words" data-other={signedIn ? "Sign in" : "Account"}>
            {signedIn ? "Account" : "Sign in"}
          </span>
        </idg-button>
      </Host>
    );
  }
}
