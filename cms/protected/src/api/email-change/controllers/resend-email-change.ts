import {
  emailChangesFor,
  type EmailChangeContext,
  type EmailChangeStrapiLike,
} from "../../../email-change/email-changes";

// Ring 2 endpoint — hand-written, from the seed camis wrote. Strapi answers
// POST /api/account/email-change/resend with it (api::email-change.resend-email-change.handle). Not public: Strapi
// authenticates the caller and asks its role (roles.json lists it for `authenticated` only), and
// camis' generated middleware applies the declared throttle of the client address first. The rules
// are in src/email-change/email-changes.ts, the same as strapi-php's.
export default ({ strapi }: { strapi: EmailChangeStrapiLike }) => ({
  handle: (context: EmailChangeContext): Promise<void> => emailChangesFor(strapi).resend(context),
});
