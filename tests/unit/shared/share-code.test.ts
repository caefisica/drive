import { describe, expect, it } from "vite-plus/test";

import { isShareCode, normalizeShareCode, randomShareCode } from "#src/shared/share-code";

describe("share codes", () => {
  it("generates canonical lowercase Crockford codes", () => {
    for (let n = 0; n < 100; n++) {
      expect(isShareCode(randomShareCode())).toBe(true);
    }
  });

  it.each([
    ["x7qm2k01", "X7QM2K01"],
    ["x7qm2k01", "x7qm2koi"],
    ["x7qm2k11", "x7qm2kIL"],
  ])("normalizes %s from %s", (canonical, typed) => {
    expect(normalizeShareCode(typed)).toBe(canonical);
  });

  it.each(["x7qm2k0", "x7qm2k01x", "x7qm2k0u", "x7qm2k0-"])("rejects %s", (code) => {
    expect(normalizeShareCode(code)).toBeNull();
  });
});
