import { liveBackend } from "../../../packages/identity/src/live-contract/live-backend.ts";
import { describeOwnership } from "../ownership";

describeOwnership(
  "strapi-php",
  liveBackend !== undefined,
  () => liveBackend?.servers.main.url ?? "",
);
