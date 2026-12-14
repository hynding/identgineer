import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];

vi.mock("@identgineer/components/custom-elements/idg-toast-region", () => ({
  defineCustomElement: () => calls.push("define idg-toast-region"),
}));
vi.mock("@identgineer/components/custom-elements/idg-toast", () => ({
  defineCustomElement: () => calls.push("define idg-toast"),
}));
vi.mock("@identgineer/components/custom-elements", () => ({
  toast: (options: { title: string }) => {
    calls.push(`toast ${options.title}`);
    return { dismiss: () => calls.push("dismiss") };
  },
}));

const { toast } = await import("./toast.ts");

describe("toast", () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it("defines the region and the toast before it asks for one, since the components' own function only creates the elements", () => {
    toast({ title: "Saved" });
    expect(calls).toEqual(["define idg-toast-region", "define idg-toast", "toast Saved"]);
  });

  it("returns the handle the components return", () => {
    toast({ title: "Saved" }).dismiss();
    expect(calls.at(-1)).toBe("dismiss");
  });
});
