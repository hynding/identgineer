import {
  isRefusedSecret,
  WRONG_CURRENT_PASSWORD,
  type DeleteAccountInput,
} from "./account-operations.ts";
import type { ClientContext } from "./client-context.ts";
import { IdentityError } from "./identity-error.ts";
import { failureOf } from "./map-error.ts";
import { isCheckedPassword, isFilled, requireObject, requireValid } from "./input-checks.ts";
import { readErrorEnvelope } from "./shapes.ts";

/**
 * Deletes the signed-in account (camis' DELETE /api/users/me): its own rows, its sessions and its
 * tokens go with it, in one transaction on the server. Needs the current password, and counts a
 * wrong one as a failed sign-in. Afterwards this tab is signed out and the other tabs are told.
 */
export const deleteAccount =
  (context: ClientContext) =>
  async (input: DeleteAccountInput): Promise<void> => {
    requireObject(input);
    requireValid(
      { password: isFilled(input.password) && isCheckedPassword(input.password) },
      { nameFields: true },
    );
    context.throttle.check();
    // It ends every session, so it takes its turn like a sign-out: nothing refreshes meanwhile.
    const ticket = context.session.ticket("session");
    return context.exclusive(async () => {
      if (!context.session.valid(ticket)) throw new IdentityError("unauthorized");
      const response = await context.authorizedRequest({
        method: "DELETE",
        path: "/api/users/me",
        body: { password: input.password },
      });
      // camis' words for a wrong password; any other refusal (its delete failing) is not one.
      if (
        isRefusedSecret(response) &&
        readErrorEnvelope(response.body)?.message === WRONG_CURRENT_PASSWORD
      ) {
        context.throttle.signInFailed();
        throw new IdentityError("invalid-credentials");
      }
      if (!response.ok) throw failureOf(response, context.clock.now());
      context.signedOut("user");
      context.crossTab.announce("signed-out");
    });
  };
