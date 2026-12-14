import { describe, expect, it } from "vitest";
import { FRAMEWORK_NAMES, FRAMEWORKS, framework, variantOf } from "./frameworks.ts";
import { policyFor, STRICT_POLICY } from "./static-server.ts";

describe("the frameworks the examples cover", () => {
  it("are React and Vue, each with the wrapper package, the example folder and the variants it claims", () => {
    expect(FRAMEWORK_NAMES).toEqual(["react", "vue"]);
    expect(FRAMEWORKS.react).toMatchObject({
      label: "React",
      example: "examples/react",
      wrapper: "react",
      variants: ["18", "19"],
      defaultVariant: "19",
    });
    expect(FRAMEWORKS.vue).toMatchObject({
      label: "Vue",
      example: "examples/vue",
      wrapper: "vue",
      variants: ["3.5.42", "3.5.47"],
      defaultVariant: "3.5.47",
    });
  });

  it("give each its own port, so that two runs side by side do not meet", () => {
    expect(FRAMEWORKS.react.defaultPort).toBe(5775);
    expect(new Set(FRAMEWORK_NAMES.map((name) => FRAMEWORKS[name].defaultPort)).size).toBe(2);
  });

  it("name the environment variables of each after the framework", () => {
    expect(FRAMEWORKS.react).toMatchObject({
      variantVariable: "REACT_MAJOR",
      portVariable: "REACT_EXAMPLE_PORT",
      workVariable: "REACT_EXAMPLE_WORK",
    });
    expect(FRAMEWORKS.vue).toMatchObject({
      variantVariable: "VUE_VERSION",
      portVariable: "VUE_EXAMPLE_PORT",
      workVariable: "VUE_EXAMPLE_WORK",
    });
  });

  it("name the Trusted Types policies each creates itself: none for React, `vue` for Vue", () => {
    expect(FRAMEWORKS.react.trustedTypePolicies).toEqual([]);
    expect(FRAMEWORKS.vue.trustedTypePolicies).toEqual(["vue"]);
  });

  it("serve React under exactly the site's policy, and Vue under it with `trusted-types vue` in place of 'none'", () => {
    expect(policyFor(FRAMEWORKS.react.trustedTypePolicies)).toBe(STRICT_POLICY);
    expect(policyFor(FRAMEWORKS.vue.trustedTypePolicies)).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types vue",
    );
  });

  it("refuse a framework that is not covered, naming the ones that are", () => {
    expect(framework("react").label).toBe("React");
    expect(() => framework("svelte")).toThrow(/svelte.*react.*vue/);
  });

  it("take the variant from the environment, and refuse one that is not tested", () => {
    expect(variantOf("react", {})).toBe("19");
    expect(variantOf("react", { REACT_MAJOR: "18" })).toBe("18");
    expect(variantOf("vue", {})).toBe("3.5.47");
    expect(variantOf("vue", { VUE_VERSION: "3.5.42" })).toBe("3.5.42");
    expect(() => variantOf("vue", { VUE_VERSION: "3.4.38" })).toThrow(
      /Vue 3\.4\.38.*3\.5\.42 or 3\.5\.47/,
    );
    expect(() => variantOf("react", { REACT_MAJOR: "17" })).toThrow(/React 17.*18 or 19/);
  });
});
