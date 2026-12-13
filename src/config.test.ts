import { describe, expect, it } from "vite-plus/test";
import type { CloudEnv } from "void";

import { getDrives } from "#src/config";

const base = { rootId: "root", clientId: "c", clientSecret: "s", refreshToken: "r" };

function drivesOf(list: Array<Record<string, unknown>>) {
  const env = { DRIVES: JSON.stringify(list.map((d) => ({ ...base, ...d }))) };
  return getDrives(env as unknown as CloudEnv["Bindings"]);
}

describe("DRIVES", () => {
  it("gives each drive its position as id and a slug from its name", () => {
    const drives = drivesOf([{ name: "E.P. de Física" }, { name: "BiblioteCAE" }]);

    expect(drives.map(({ id, slug }) => ({ id, slug }))).toEqual([
      { id: 0, slug: "ep-de-fisica" },
      { id: 1, slug: "bibliotecae" },
    ]);
  });

  it("keeps an explicit id and slug", () => {
    const [drive] = drivesOf([{ name: "Mine", id: 7, slug: "notas" }]);

    expect(drive).toMatchObject({ id: 7, slug: "notas" });
  });

  it.each([
    { case: "a digits-only slug", list: [{ name: "2024" }], error: /needs a letter/ },
    {
      case: "a slug with other characters",
      list: [{ name: "a", slug: "A b" }],
      error: /needs a letter/,
    },
    { case: "a reserved slug", list: [{ name: "Search" }], error: /reserved/ },
    { case: "a negative id", list: [{ name: "a", id: -1 }], error: /whole number/ },
    {
      case: "a repeated id",
      list: [{ name: "a" }, { name: "b", id: 0 }],
      error: /id 0 is used twice/,
    },
    {
      case: "a repeated slug",
      list: [{ name: "Física" }, { name: "fisica" }],
      error: /used twice/,
    },
  ])("rejects $case", (c) => {
    expect(() => drivesOf(c.list)).toThrow(c.error);
  });
});
