import { fileURLToPath } from "node:url";

/** The packages meant for users, in the order they build: a package comes after what it depends on. */
export const SHIPPED_PACKAGE_DIRECTORIES = [
  "tokens",
  "variations",
  "brand",
  "identity",
  "tracking",
  "components",
  "react",
  "vue",
  "angular",
] as const;

export type ShippedPackageDirectory = (typeof SHIPPED_PACKAGE_DIRECTORIES)[number];

export const REPOSITORY_ROOT = fileURLToPath(new URL("../..", import.meta.url));

export function packageName(directory: ShippedPackageDirectory): string {
  return `@identgineer/${directory}`;
}

export function packageDirectory(directory: ShippedPackageDirectory): string {
  return `${REPOSITORY_ROOT}packages/${directory}`;
}

export function allowlistPath(directory: ShippedPackageDirectory): string {
  return fileURLToPath(new URL(`allowlists/${directory}.txt`, import.meta.url));
}
