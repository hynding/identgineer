import { angularSnippet } from "./angular.ts";
import { htmlSnippet } from "./html.ts";
import type { SnippetWriter } from "./model.ts";
import { reactSnippet } from "./react.ts";
import { vueSnippet } from "./vue.ts";

export type { Snippet, SnippetWriter } from "./model.ts";

/** The tabs of the snippet panel, in order. */
export const FRAMEWORKS = ["html", "react", "vue", "angular"] as const;
export type Framework = (typeof FRAMEWORKS)[number];

export const FRAMEWORK_LABELS: Readonly<Record<Framework, string>> = {
  html: "HTML",
  react: "React",
  vue: "Vue",
  angular: "Angular",
};

export const SNIPPET_WRITERS: Readonly<Record<Framework, SnippetWriter>> = {
  html: htmlSnippet,
  react: reactSnippet,
  vue: vueSnippet,
  angular: angularSnippet,
};

export function isFramework(value: unknown): value is Framework {
  return FRAMEWORKS.some((framework) => framework === value);
}
