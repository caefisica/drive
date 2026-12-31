import { describe, expect, it } from "vite-plus/test";
import type { CloudEnv } from "void";

import { getDrives } from "#src/server/platform/config";

const base = { rootId: "root", clientId: "c", clientSecret: "s", refreshToken: "r" };

function drivesOf(list: Array<Record<string, unknown>>) {
  const env = { DRIVES: JSON.stringify(list.map((d) => ({ ...base, ...d }))) };
  return getDrives(env as unknown as CloudEnv["Bindings"]);
}

describe("DRIVES", () => {
  it("gives each drive its position as id, unless it sets one", () => {
    const drives = drivesOf([{ name: "a" }, { name: "b" }, { name: "c", id: 7 }]);

    expect(drives.map(({ id }) => id)).toEqual([0, 1, 7]);
  });

  it.each([
    { case: "a negative id", list: [{ name: "a", id: -1 }], error: /whole number/ },
    {
      case: "a repeated id",
      list: [{ name: "a" }, { name: "b", id: 0 }],
      error: /id 0 is used twice/,
    },
  ])("rejects $case", (c) => {
    expect(() => drivesOf(c.list)).toThrow(c.error);
  });
});
