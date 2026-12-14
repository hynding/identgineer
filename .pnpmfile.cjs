"use strict";
// pnpm rewrites the `workspace:` ranges of a manifest it packs asynchronously and writes each
// dependency field's keys in the order those rewrites finish, so the packed package.json, and the
// tarball's bytes, differed between two packs of the same tree. A release publishes the tarballs the
// gate checked and proves it by checksum, so this puts every field back in the order the workspace
// manifest writes it. pnpm 10 loads only `.pnpmfile.cjs`, hence CommonJS.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

function inSourceOrder(packed, source) {
  const order = Object.keys(source);
  const known = order.filter((name) => Object.hasOwn(packed, name));
  const added = Object.keys(packed)
    .filter((name) => !Object.hasOwn(source, name))
    .sort();
  return Object.fromEntries([...known, ...added].map((name) => [name, packed[name]]));
}

function beforePacking(manifest, directory) {
  const source = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
  for (const field of DEPENDENCY_FIELDS) {
    if (manifest[field] !== undefined) {
      manifest[field] = inSourceOrder(manifest[field], source[field] ?? {});
    }
  }
  return manifest;
}

module.exports = { hooks: { beforePacking } };
