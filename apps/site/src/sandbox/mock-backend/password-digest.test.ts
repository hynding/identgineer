import { describe, expect, it } from "vitest";
import { digestPassword } from "./password-digest.ts";

describe("the password digest", () => {
  it("is 64 hexadecimal characters that hold nothing of the password", async () => {
    const digest = await digestPassword("salt-1", "hunter2-hunter2");
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).not.toContain("hunter2");
  });

  it("is the same for the same salt and password, and for neither changed, different", async () => {
    const same = await digestPassword("salt-1", "password");
    expect(await digestPassword("salt-1", "password")).toBe(same);
    expect(await digestPassword("salt-2", "password")).not.toBe(same);
    expect(await digestPassword("salt-1", "password ")).not.toBe(same);
    expect(await digestPassword("salt-1", "Password")).not.toBe(same);
  });

  it("does not let the salt and the password trade characters", async () => {
    expect(await digestPassword("ab", "c")).not.toBe(await digestPassword("a", "bc"));
  });

  it("takes any text, a lone surrogate and a NUL included", async () => {
    await expect(digestPassword("salt", "\ud800\u0000")).resolves.toMatch(/^[0-9a-f]{64}$/);
  });
});
