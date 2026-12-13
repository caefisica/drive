import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";
import { notCrawledError } from "#src/services/listing";
import { loadPage, routePage, type ShownPage } from "#src/services/page";

export type Props = InferProps<typeof loader>;

// Props hold one key, `page`, whatever its type. Void declares a page component's props once, from
// the keys of the first props it renders, so a key that only some page types carry would be
// dropped on every later page of another type.
export const loader = defineHandler(async (c) => {
  const raw = c.req.param("path") ?? "";
  const route = routePage(raw, c.env);
  if (!route) return c.notFound();
  if ("redirect" in route) return c.redirect(route.redirect, 301);

  const page = await loadPage(route.request, raw, c.req.header("cookie"), c.env);
  if (page.type === "not-crawled") throw notCrawledError(c);
  if (page.type === "not-found") return c.notFound();
  return { page };
});

export const head = defineHead<{ page: ShownPage }>((_c, { page }) => ({
  title: pageTitle(page),
}));

function pageTitle(page: ShownPage): string {
  if (page.type === "locked") return "Carpeta protegida";
  if (page.type === "file") return page.file.name;
  return page.segments.at(-1) ?? page.drive.name;
}
