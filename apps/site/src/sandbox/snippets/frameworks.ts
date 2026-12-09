// The tabs of the snippet panel, apart from the writers, so the page can draw them before the writers
// (the larger part of the panel) are loaded.

/** The tabs of the snippet panel, in order. */
export const FRAMEWORKS = ["html", "react", "vue", "angular"] as const;
export type Framework = (typeof FRAMEWORKS)[number];

export const FRAMEWORK_LABELS: Readonly<Record<Framework, string>> = {
  html: "HTML",
  react: "React",
  vue: "Vue",
  angular: "Angular",
};

export function isFramework(value: unknown): value is Framework {
  return FRAMEWORKS.some((framework) => framework === value);
}
