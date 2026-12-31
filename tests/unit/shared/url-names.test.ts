import { describe, expect, it } from "vite-plus/test";

import { parseUrlName, parseUrlPath, urlName, urlPath, withUrlNames } from "#src/shared/url-names";

const file = (id: string, name: string) => ({ id, name });

describe("withUrlNames", () => {
  it("leaves a name that no sibling shares as it is", () => {
    expect(withUrlNames([file("a", "x.txt"), file("b", "y.txt")]).map((f) => f.urlName)).toEqual([
      "x.txt",
      "y.txt",
    ]);
  });

  it("gives every file of a shared name its ID, and only those files", () => {
    const named = withUrlNames([file("a", "x.txt"), file("b", "x.txt"), file("c", "y.txt")]);

    expect(named.map((f) => f.urlName)).toEqual(["x.txt (dupID: a)", "x.txt (dupID: b)", "y.txt"]);
  });

  it("keeps the file's own name next to its URL name", () => {
    expect(withUrlNames([file("a", "x"), file("b", "x")])[0]).toEqual({
      id: "a",
      name: "x",
      urlName: "x (dupID: a)",
    });
  });

  it("does not treat names that differ only in case as shared", () => {
    expect(withUrlNames([file("a", "X"), file("b", "x")]).map((f) => f.urlName)).toEqual([
      "X",
      "x",
    ]);
  });
});

describe("urlName", () => {
  it("suffixes a name that already looks like a suffixed one", () => {
    expect(urlName("x (dupID: z)", "q", false)).toBe("x (dupID: z) (dupID: q)");
  });

  it("gives every file of a folder its own URL name, whatever the names are", () => {
    // A file named like another file's suffixed name must not take that file's URL.
    const folder = withUrlNames([
      file("A", "x"),
      file("B", "x"),
      file("C", "x (dupID: B)"),
      file("D", "x (dupID: B) (dupID: C)"),
      file("E", "y"),
    ]);

    const names = folder.map((f) => f.urlName);

    expect(new Set(names).size).toBe(folder.length);
  });
});

describe("parseUrlName", () => {
  it("returns a plain name with no ID", () => {
    expect(parseUrlName("notes.md")).toEqual({ name: "notes.md", id: null });
  });

  it("splits a suffixed name into the file's name and ID", () => {
    expect(parseUrlName("notes.md (dupID: 1AbC_d-e)")).toEqual({
      name: "notes.md",
      id: "1AbC_d-e",
    });
  });

  it("takes the last suffix when the name holds one itself", () => {
    expect(parseUrlName("x (dupID: B) (dupID: C)")).toEqual({ name: "x (dupID: B)", id: "C" });
  });

  it("reads back what urlName wrote, for every file of a folder", () => {
    const folder = withUrlNames([
      file("A", "x"),
      file("B", "x"),
      file("C", "x (dupID: B)"),
      file("D", "multi\nline (dupID: E)"),
    ]);

    for (const f of folder) {
      const { name, id } = parseUrlName(f.urlName);
      const resolved = folder.filter(
        (other) => other.name === name && (id === null || other.id === id),
      );

      expect(resolved).toEqual([f]);
    }
  });
});

describe("parseUrlPath", () => {
  it("reads back every segment urlPath wrote", () => {
    const names = ["a/b", "c#d", "e f (dupID: x)", "🔬 Cursos/Posgrado", "100%"];

    expect(parseUrlPath(urlPath(2, names, false))).toEqual({
      segments: ["2", ...names],
      isFolder: false,
    });
  });

  it("reads a folder's trailing slash", () => {
    expect(parseUrlPath(urlPath(2, ["a/b"], true))).toEqual({
      segments: ["2", "a/b"],
      isFolder: true,
    });
  });

  it("keeps an encoded slash inside one segment", () => {
    expect(parseUrlPath("/0/%F0%9F%94%AC%20Cursos%2FPosgrado/examen.txt")).toEqual({
      segments: ["0", "🔬 Cursos/Posgrado", "examen.txt"],
      isFolder: false,
    });
  });

  it("decodes once, so a doubly encoded slash stays encoded text", () => {
    expect(parseUrlPath("/0/a%252Fb")).toEqual({ segments: ["0", "a%2Fb"], isFolder: false });
  });

  it("rejects malformed percent encoding instead of reading it as another name", () => {
    expect(parseUrlPath("/0/a%zz")).toBeNull();
    expect(parseUrlPath("/0/%E0%A4%A")).toBeNull();
  });

  it("rejects a path that does not start at the root", () => {
    expect(parseUrlPath("0/a")).toBeNull();
  });
});

describe("urlPath", () => {
  it("ends a folder's path with a slash and a file's without", () => {
    expect(urlPath(2, ["a", "b"], true)).toBe("/2/a/b/");
    expect(urlPath(2, ["a", "b"], false)).toBe("/2/a/b");
  });

  it("is the drive's own path with no names", () => {
    expect(urlPath(2, [], true)).toBe("/2/");
  });

  it("encodes each name, so a slash or a hash stays inside its segment", () => {
    expect(urlPath(2, ["a/b", "c#d", "e f (dupID: x)"], false)).toBe(
      "/2/a%2Fb/c%23d/e%20f%20(dupID%3A%20x)",
    );
  });
});
