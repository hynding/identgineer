// Where the packages are published, and from which branch. Two of these values are placeholders the
// maintainer has not chosen yet, and `placeholders` names them: while it names any, the guard refuses a
// real publish. Going live (docs/PUBLISHING.md) sets the real values and empties the list.
export interface ReleaseSettings {
  /** The npm scope every published package is named under. */
  readonly scope: string;
  /** The registry npm publishes to. */
  readonly registry: string;
  /** The only branch a real publish may run from. */
  readonly defaultBranch: string;
  /** The settings above that are still placeholders. */
  readonly placeholders: readonly ("scope" | "registry")[];
}

export const RELEASE_SETTINGS: ReleaseSettings = {
  scope: "@identgineer",
  // `.invalid` is reserved (RFC 2606): nothing can answer at this address.
  registry: "https://registry.invalid/",
  defaultBranch: "main",
  placeholders: ["scope", "registry"],
};
