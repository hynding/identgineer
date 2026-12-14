/** What differs between the examples: the wrapper under test, where its example is, and the versions it claims. */
export interface Framework {
  readonly label: string;
  /** The folder of the example, from the repository's root. */
  readonly example: string;
  /** The directory of the wrapper package under packages/. */
  readonly wrapper: string;
  /** The versions of the framework the wrappers are tested against, which the install can pin. */
  readonly variants: readonly string[];
  readonly defaultVariant: string;
  readonly defaultPort: number;
  /** The environment variable that picks the variant under test. */
  readonly variantVariable: string;
  /**
   * The Trusted Types policies the framework's runtime creates as it loads, which the site's
   * `trusted-types 'none'` would report as violations: Vue's runtime-dom creates `vue`. Angular
   * creates its policies only when it first sets markup from a string, so it has none here.
   */
  readonly trustedTypePolicies: readonly string[];
  /** How the built index.html names its script: Vite puts it under /assets/, Angular beside the page. */
  readonly scriptSource: string;
  readonly portVariable: string;
  readonly workVariable: string;
}

export const FRAMEWORKS = {
  react: {
    label: "React",
    example: "examples/react",
    wrapper: "react",
    variants: ["18", "19"],
    defaultVariant: "19",
    defaultPort: 5775,
    trustedTypePolicies: [],
    scriptSource: 'src="/assets/',
    variantVariable: "REACT_MAJOR",
    portVariable: "REACT_EXAMPLE_PORT",
    workVariable: "REACT_EXAMPLE_WORK",
  },
  vue: {
    label: "Vue",
    example: "examples/vue",
    wrapper: "vue",
    variants: ["3.5.42", "3.5.47"],
    defaultVariant: "3.5.47",
    defaultPort: 5776,
    trustedTypePolicies: ["vue"],
    scriptSource: 'src="/assets/',
    variantVariable: "VUE_VERSION",
    portVariable: "VUE_EXAMPLE_PORT",
    workVariable: "VUE_EXAMPLE_WORK",
  },
  angular: {
    label: "Angular",
    example: "examples/angular",
    wrapper: "angular",
    variants: ["22.1.1", "22.3.3"],
    defaultVariant: "22.3.3",
    defaultPort: 5777,
    trustedTypePolicies: [],
    scriptSource: 'src="main-',
    variantVariable: "ANGULAR_VERSION",
    portVariable: "ANGULAR_EXAMPLE_PORT",
    workVariable: "ANGULAR_EXAMPLE_WORK",
  },
} as const satisfies Record<string, Framework>;

export type FrameworkName = keyof typeof FRAMEWORKS;
export const FRAMEWORK_NAMES = Object.keys(FRAMEWORKS) as FrameworkName[];

export function framework(name: string): Framework {
  const found = (FRAMEWORKS as Record<string, Framework | undefined>)[name];
  if (found === undefined) {
    throw new Error(`${name} is not an example: ${FRAMEWORK_NAMES.join(" or ")}`);
  }
  return found;
}

export function frameworkName(text: string | undefined): FrameworkName | undefined {
  return FRAMEWORK_NAMES.find((name) => name === text);
}

export function checkedVariant(name: FrameworkName, variant: string): string {
  const { label, variants }: Framework = FRAMEWORKS[name];
  if (!variants.includes(variant)) {
    throw new Error(`${label} ${variant} is not tested here: ${variants.join(" or ")}`);
  }
  return variant;
}

/** The variant under test: the environment's, or the one the example is written for. */
export function variantOf(name: FrameworkName, env: Record<string, string | undefined>): string {
  const { variantVariable, defaultVariant } = FRAMEWORKS[name];
  const text = env[variantVariable];
  return checkedVariant(name, text === undefined || text === "" ? defaultVariant : text);
}
