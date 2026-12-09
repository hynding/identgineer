// The tabs of the snippet panel, apart from the writers, so the page can draw them before the writers
// (the larger part of the panel) are loaded. Only the gate imports this: a module that the gate and the
// panel both import is a script of its own, which every visit fetches, so the gate hands the tabs to the panel.

/** The tabs of the snippet panel, in order. */
export const FRAMEWORKS = ["html", "react", "vue", "angular"] as const;
export type Framework = (typeof FRAMEWORKS)[number];

export const FRAMEWORK_LABELS: Readonly<Record<Framework, string>> = {
  html: "HTML",
  react: "React",
  vue: "Vue",
  angular: "Angular",
};

/** A tab of the panel: what the gate draws before the writers are there, and gives the panel to draw. */
export interface FrameworkTab {
  readonly framework: Framework;
  readonly label: string;
}

export const FRAMEWORK_TABS: readonly FrameworkTab[] = FRAMEWORKS.map((framework) => ({
  framework,
  label: FRAMEWORK_LABELS[framework],
}));
