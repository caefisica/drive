import { createSSRApp, h, type Component } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it } from "vite-plus/test";

import SearchPage from "../../pages/search.vue";
import type { Props as SearchProps } from "../../pages/search.server";
import BrowsePage from "#src/client/browse/BrowsePage.vue";
import type { DirectoryPage } from "#src/shared/view-models";

function render(component: Component, props: Record<string, unknown>): Promise<string> {
  return renderToString(createSSRApp({ render: () => h(component, props) }));
}

// The Vue plugin strips a page's props typed from its loader, and Void declares them from the
// loader's result before the first render. A page here is given them the same way.
function renderPage(component: Component, props: Record<string, unknown>): Promise<string> {
  return render({ ...component, props: Object.keys(props) } as Component, props);
}

const drive = { id: 1, name: "BiblioteCAE", kind: "shared_drive" as const };

function directory(segments: string[], count: number): DirectoryPage {
  return {
    type: "directory",
    drives: [drive],
    drive,
    driveIdx: 1,
    path: "/1/",
    contributeUrl: null,
    segments,
    shareId: null,
    items: [
      {
        id: "folder",
        name: "Libros",
        urlName: "Libros",
        mimeType: "application/vnd.google-apps.folder",
        modifiedTime: "2024-05-24T00:00:00Z",
        kind: "folder",
      },
      ...Array.from({ length: count - 1 }, (_, n) => ({
        id: `file-${n}`,
        name: `notas-${n}.pdf`,
        urlName: `notas-${n}.pdf`,
        mimeType: "application/pdf",
        size: 43_520,
        modifiedTime: "2024-05-24T00:00:00Z",
        kind: "pdf" as const,
      })),
    ],
  } as DirectoryPage;
}

describe("browse page", () => {
  it.each([
    { count: 50, filter: false },
    { count: 51, filter: true },
  ])("offers a folder filter above 50 items: $count", async ({ count, filter }) => {
    const html = await render(BrowsePage, { page: directory(["Libros"], count) });

    expect(html.includes('placeholder="Escribe para filtrar"')).toBe(filter);
  });

  it("shows the copy-link action and the contribute link only when a URL is configured", async () => {
    const url = "https://forms.gle/x";
    const without = await render(BrowsePage, { page: directory([], 2) });
    const withUrl = await render(BrowsePage, { page: { ...directory([], 2), contributeUrl: url } });

    expect(without).toContain("Copiar enlace");
    expect(without).not.toContain("Aportar");
    expect(withUrl).toContain(`href="${url}"`);
    expect(withUrl).toContain("Aportar");
  });

  it("shows size and date on a file row and neither on a folder row", async () => {
    const html = await render(BrowsePage, { page: directory(["Libros"], 2) });
    const rows = html.split('class="file-row"').slice(1);

    expect(rows[0]).toContain("Libros");
    expect(rows[0]).not.toMatch(/KB|2024/);
    expect(rows[1]).toContain("42.5 KB");
    expect(rows[1]).toContain("2024");
  });

  it("gives a folder a visible title and omits empty metadata columns", async () => {
    const html = await render(BrowsePage, { page: directory([], 1) });

    expect(html).toMatch(/<h1[^>]*>(?:<!--\[-->)?\s*BiblioteCAE\s*(?:<!--\]-->)?<\/h1>/);
    expect(html).not.toContain("Tamaño");
    expect(html).not.toContain("Modificado");
    expect(html).not.toContain('aria-label="Ruta"');
  });

  it("keeps slashes inside their segments in breadcrumb and row links", async () => {
    const page = directory(["🔬 Cursos/Posgrado", "Actual"], 2);
    page.items[0] = { ...page.items[0], name: "Cursos/Posgrado", urlName: "Cursos/Posgrado" };

    const html = await render(BrowsePage, { page });
    const parent = "/1/%F0%9F%94%AC%20Cursos%2FPosgrado/";

    expect(html).toContain(`href="${parent}"`);
    expect(html).toContain(`href="${parent}Actual/Cursos%2FPosgrado/"`);
  });
});

describe("search page", () => {
  const hit = {
    id: "landau",
    driveIdx: 1,
    driveName: "BiblioteCAE",
    name: "V1. Mecánica.pdf",
    kind: "pdf" as const,
    size: 9_646_899,
    folder: "Libros / Colecciones",
    url: "/1/Libros/Colecciones/V1.%20Mec%C3%A1nica.pdf",
  };
  const base: SearchProps = { q: "mecanica", error: null, scope: null, hits: [hit], more: false };
  const scope = { name: "BiblioteCAE" };

  it("names the drive in a hit's path only when the search spans every drive", async () => {
    const everywhere = await renderPage(SearchPage, base);
    const scoped = await renderPage(SearchPage, { ...base, scope });

    expect(everywhere).toContain("BiblioteCAE / Libros / Colecciones");
    expect(scoped).not.toContain("BiblioteCAE / Libros");
    expect(scoped).toContain("Libros / Colecciones");
    expect(scoped).toContain("9.2 MB");
  });

  it("links a scoped search with no hits to the same search across every drive", async () => {
    const html = await renderPage(SearchPage, { ...base, scope, hits: [] });

    expect(html).toContain("Sin resultados");
    expect(html).toContain('href="/search?q=mecanica"');
    expect(html).toContain("Buscar en todos los drives");
  });
});
