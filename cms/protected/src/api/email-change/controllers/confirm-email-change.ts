import {
  emailChangesFor,
  type EmailChangeContext,
  type EmailChangeStrapiLike,
} from "../../../email-change/email-changes";

// Ring 2 endpoint — hand-written, from the seed camis wrote. Strapi answers
// POST /api/account/email-change/confirm with it (api::email-change.confirm-email-change.handle). Public: the emailed code
// is the credential, and the handler the only authorization;
// camis' generated middleware applies the declared throttle of the client address first. The rules
// are in src/email-change/email-changes.ts, the same as strapi-php's.
export default ({ strapi }: { strapi: EmailChangeStrapiLike }) => ({
  handle: (context: EmailChangeContext): Promise<void> => emailChangesFor(strapi).confirm(context),
});
