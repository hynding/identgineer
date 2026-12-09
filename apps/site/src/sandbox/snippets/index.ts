import { angularSnippet } from "./angular.ts";
import { htmlSnippet } from "./html.ts";
import type { SnippetWriter } from "./model.ts";
import { reactSnippet } from "./react.ts";
import { vueSnippet } from "./vue.ts";
import type { Framework } from "./frameworks.ts";

export type { Snippet, SnippetWriter } from "./model.ts";
// The tabs themselves are in frameworks.ts, which the gate imports and the panel is handed: see
// lazy-imports.test.ts.
export type { Framework, FrameworkTab } from "./frameworks.ts";

export const SNIPPET_WRITERS: Readonly<Record<Framework, SnippetWriter>> = {
  html: htmlSnippet,
  react: reactSnippet,
  vue: vueSnippet,
  angular: angularSnippet,
};
