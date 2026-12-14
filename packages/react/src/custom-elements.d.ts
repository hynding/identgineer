// Only for `pnpm typecheck`, which runs before the components are built: a built package has these
// modules, and the build (tsconfig.build.json) and the tarball gate read their real declarations.
declare module "@identgineer/components/custom-elements/idg-*" {
  export const defineCustomElement: () => void;
}
declare module "@identgineer/components/custom-elements" {
  export { toast } from "@identgineer/components";
}
