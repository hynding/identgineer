// Hand-written: camis writes src/index.ts and users-permissions' extension, and no extension of the
// email plugin, so this one is where the project's own boot code goes without replacing a file
// camis writes. Every project loads the email plugin (users-permissions sends through it).
import {
  refuseTokensFromBeforeCredentialChanges,
  type CredentialStrapiLike,
} from "../../credential-change/credential-change";
import {
  refuseInvisiblePropertyNames,
  type NameStrapiLike,
} from "../../middlewares/require-visible-property-name";

interface EmailPlugin {
  bootstrap?: (deps: { strapi: CredentialStrapiLike & NameStrapiLike }) => unknown;
}

export default (plugin: EmailPlugin): EmailPlugin => {
  const bootstrap = plugin.bootstrap;
  plugin.bootstrap = async (deps) => {
    await bootstrap?.(deps);
    // Before Strapi serves a request: its plugins bootstrap ahead of the server's start.
    refuseTokensFromBeforeCredentialChanges(deps.strapi);
    refuseInvisiblePropertyNames(deps.strapi);
  };
  return plugin;
};
