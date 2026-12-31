import { formatDate, formatSize } from "#src/shared/format";
import { KIND_DISPLAY } from "#src/shared/kind-display";
import type { ShownPage } from "#src/shared/view-models";
import { parseUrlName } from "#src/shared/url-names";

const SITE_NAME = "Drive de @caefisica";

export function pageTitle(page: ShownPage): string {
  if (page.type === "locked") return "Carpeta protegida";
  if (page.type === "file") return page.file.name;
  const segment = page.segments.at(-1);
  return segment ? parseUrlName(segment).name : page.drive.name;
}

function countText(count: number): string {
  return count === 1 ? "1 elemento" : `${count} elementos`;
}

// Social previews get the same facts the header shows. A locked page names neither the file nor
// its folder, since the preview crawler carries no unlock cookie.
export function pageDescription(page: ShownPage): string {
  if (page.type === "locked") return `Carpeta protegida de ${page.drive.name}`;
  if (page.type === "directory") return `${countText(page.items.length)} en ${page.drive.name}`;

  const details = [
    KIND_DISPLAY[page.file.kind].label,
    formatSize(page.file.size),
    formatDate(page.file.modifiedTime),
  ].filter(Boolean);
  return [...details, page.drive.name].join(" · ");
}

export function pageHead(page: ShownPage, origin: string) {
  const title = pageTitle(page);
  const description = pageDescription(page);

  return {
    title,
    meta: [
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { property: "og:url", content: new URL(page.path, origin).href },
      { property: "og:site_name", content: SITE_NAME },
      { name: "twitter:card", content: "summary" },
    ],
  };
}
