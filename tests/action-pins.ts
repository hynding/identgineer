// Every action the release and deploy workflows use, pinned by the full commit its version tag
// names. Each commit was checked against the action's repository
// (`git ls-remote https://github.com/<action> refs/tags/<tag>`); docs/PUBLISHING.md says how to move
// one.
export const PINS: Readonly<Record<string, { readonly commit: string; readonly tag: string }>> = {
  "actions/checkout": { commit: "3d3c42e5aac5ba805825da76410c181273ba90b1", tag: "v7.0.1" },
  "pnpm/action-setup": { commit: "73e46992e05b19abd31f2f3c20e0e7370d762115", tag: "v6.1.1" },
  "actions/setup-node": { commit: "949feb2413d6458794dcd2491c4babbbce0c15c1", tag: "v7.1.0" },
  "actions/upload-artifact": { commit: "043fb46d1a93c77aae656e7c1c64a875d1fc6a0a", tag: "v7.0.1" },
  "actions/download-artifact": {
    commit: "9000827ccba6bdab643e8b6fd33ac0654aef8333",
    tag: "v8.0.2",
  },
};
