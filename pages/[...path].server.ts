import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";
import type { ShownPage } from "#src/shared/view-models";
import { pageHead } from "#src/server/browse/page-meta";
import { loadPage, routePage } from "#src/server/browse/page";
import { notCrawledError } from "#src/server/catalog/listing";

export type Props = InferProps<typeof loader>;

// Props hold one key, `page`, whatever its type. Void declares a page component's props once, from
// the keys of the first props it renders, so a key that only some page types carry would be
// dropped on every later page of another type.
export const loader = defineHandler(async (c) => {
  const url = new URL(c.req.url);
  const raw = url.pathname;
  const request = routePage(raw, c.env);
  if (!request) return c.notFound();

  const page = await loadPage(request, raw, url.origin, c.req.header("cookie"), c.env);
  if (page.type === "not-crawled") throw notCrawledError(c);
  if (page.type === "not-found") return c.notFound();
  return { page };
});

export const head = defineHead<{ page: ShownPage }>((c, { page }) =>
  pageHead(page, new URL(c.req.url).origin),
);
