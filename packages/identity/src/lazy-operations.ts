/**
 * The operations the client fetches on first use (`identity-client.ts`): only the account's own
 * page changes its address or deletes it, and every other page with the client would fetch them.
 */
export { deleteAccount } from "./account-deletion-operations.ts";
export {
  cancelEmailChange,
  confirmEmailChange,
  pendingEmailChange,
  requestEmailChange,
  resendEmailChange,
} from "./email-change-operations.ts";
