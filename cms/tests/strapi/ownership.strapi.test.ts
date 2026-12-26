import { afterAll, beforeAll } from "vitest";
import { describeOwnership } from "../ownership";
import { live, startBackend, type Backend } from "./backend";

let backend: Backend | undefined;

beforeAll(async () => {
  if (live) backend = await startBackend("refresh", { name: "ownership" });
});
afterAll(() => backend?.stop());

describeOwnership("the generated Strapi project", live, () => backend?.base ?? "");
