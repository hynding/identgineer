import { angularSnippet } from "./angular.ts";
import { htmlSnippet } from "./html.ts";
import type { SnippetWriter } from "./model.ts";
import { reactSnippet } from "./react.ts";
import { vueSnippet } from "./vue.ts";
import type { Framework } from "./frameworks.ts";

export type { Snippet, SnippetWriter } from "./model.ts";
export { FRAMEWORKS, FRAMEWORK_LABELS, isFramework, type Framework } from "./frameworks.ts";

export const SNIPPET_WRITERS: Readonly<Record<Framework, SnippetWriter>> = {
  html: htmlSnippet,
  react: reactSnippet,
  vue: vueSnippet,
  angular: angularSnippet,
};
