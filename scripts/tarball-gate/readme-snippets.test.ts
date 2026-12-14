import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { typedSnippets } from "./readme-snippets.ts";

const FENCE = "```";

describe("typedSnippets", () => {
  it("takes the ts and tsx blocks, each as a file named for its place in the document", () => {
    const markdown = [
      "# Title",
      `${FENCE}tsx`,
      "const a = <b />;",
      FENCE,
      "text",
      `${FENCE}css`,
      "@import 'x';",
      FENCE,
      `${FENCE}ts`,
      "const c = 1;",
      FENCE,
      `${FENCE}sh`,
      "pnpm install",
      FENCE,
    ].join("\n");
    expect(typedSnippets("readme", markdown)).toEqual({
      "readme-snippet-1.tsx": "const a = <b />;\n",
      "readme-snippet-2.ts": "const c = 1;\n",
    });
  });

  it("takes a vue block as a single-file component, which a compiler of Vue reads", () => {
    const markdown = [
      `${FENCE}vue`,
      '<script setup lang="ts">',
      "const a = 1;",
      "</script>",
      FENCE,
      `${FENCE}ts`,
      "const b = 2;",
      FENCE,
    ].join("\n");
    expect(typedSnippets("readme", markdown)).toEqual({
      "readme-snippet-1.vue": '<script setup lang="ts">\nconst a = 1;\n</script>\n',
      "readme-snippet-2.ts": "const b = 2;\n",
    });
  });

  it("finds none in a document without one", () => {
    expect(typedSnippets("readme", "no code here")).toEqual({});
  });

  it("refuses a block that never closes, which would hide the rest of the document", () => {
    expect(() => typedSnippets("readme", `${FENCE}ts\nconst a = 1;\n`)).toThrow(/never closed/);
  });
});

describe("the snippets of the Vue README", () => {
  const readme = readFileSync(
    fileURLToPath(new URL("../../packages/vue/README.md", import.meta.url)),
    "utf8",
  );

  it("have both kinds, so the gate's checks of a ts block and of a component are not empty", () => {
    const names = Object.keys(typedSnippets("vue-readme", readme));
    expect(names.filter((name) => name.endsWith(".ts")).length).toBeGreaterThanOrEqual(1);
    expect(names.filter((name) => name.endsWith(".vue")).length).toBeGreaterThanOrEqual(3);
  });
});

describe("the snippets of the React README", () => {
  it("has some, so the gate's check of them is not empty", () => {
    const readme = readFileSync(
      fileURLToPath(new URL("../../packages/react/README.md", import.meta.url)),
      "utf8",
    );
    expect(Object.keys(typedSnippets("react-readme", readme)).length).toBeGreaterThanOrEqual(3);
  });
});
