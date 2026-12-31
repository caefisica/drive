import { describe, expect, it } from "vite-plus/test";

import { pageDescription, pageHead, pageTitle } from "#src/server/browse/page-meta";
import type { DirectoryPage, FilePage, ShownPage } from "#src/shared/view-models";

type LockedPage = Extract<ShownPage, { type: "locked" }>;

const origin = "https://drive.caefisica.workers.dev";
const drive = { id: 0, name: "Biblioteca", kind: "shared_drive" as const };
const frame = {
  drives: [drive],
  drive,
  driveIdx: 0,
  contributeUrl: null,
};

function content(head: ReturnType<typeof pageHead>, key: "name" | "property", value: string) {
  return head.meta.find((meta) => meta[key] === value)?.content;
}

describe("browse metadata", () => {
  it("describes a file for search and social previews", () => {
    const page = {
      ...frame,
      type: "file",
      path: "/0/Cursos/examen.pdf",
      segments: ["Cursos"],
      file: {
        id: "file1",
        name: "examen.pdf",
        kind: "pdf",
        size: 102_400,
        modifiedTime: "2026-01-02T03:04:05.000Z",
      },
    } as FilePage;

    const head = pageHead(page, origin);

    expect(head.title).toBe("examen.pdf");
    expect(content(head, "name", "description")).toContain("PDF");
    expect(content(head, "property", "og:title")).toBe("examen.pdf");
    expect(content(head, "property", "og:description")).toContain("100.0 KB");
    expect(content(head, "property", "og:url")).toBe(`${origin}/0/Cursos/examen.pdf`);
    expect(content(head, "property", "og:site_name")).toBe("Drive de @caefisica");
    expect(content(head, "name", "twitter:card")).toBe("summary");
  });

  it("uses a folder's display name rather than its duplicate URL suffix", () => {
    const page = {
      ...frame,
      type: "directory",
      path: "/0/Docs%20(dupID%3A%20abc)/",
      segments: ["Docs (dupID: abc)"],
      shareId: "abc",
      items: [{}],
    } as DirectoryPage;

    expect(pageTitle(page)).toBe("Docs");
    expect(pageDescription(page)).toBe("1 elemento en Biblioteca");
  });

  it("does not name a locked folder in a preview", () => {
    const page = {
      ...frame,
      type: "locked",
      path: "/0/Secret/",
      segments: ["Secret"],
      folderId: "folder1",
    } as LockedPage;

    expect(pageTitle(page)).toBe("Carpeta protegida");
    expect(pageDescription(page)).toBe("Carpeta protegida de Biblioteca");
    expect(pageDescription(page)).not.toContain("Secret");
  });
});
