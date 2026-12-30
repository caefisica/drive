import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";
import { getDrives } from "#src/config";
import { pageHead } from "#src/page-meta";
import { notCrawledError } from "#src/services/listing";
import { loadPage, type ShownPage } from "#src/services/page";

export type Props = InferProps<typeof loader>;

// The site opens on the first drive's root, served in place.
export const loader = defineHandler(async (c) => {
  const first = getDrives(c.env)[0];
  if (!first) return { page: null };

  const request = { driveIdx: first.id, segments: [], isDirectory: true };
  const origin = new URL(c.req.url).origin;
  const page = await loadPage(request, "/", origin, c.req.header("cookie"), c.env);
  if (page.type === "not-crawled") throw notCrawledError(c);
  if (page.type === "not-found") return c.notFound();
  return { page: page as ShownPage };
});

export const head = defineHead<Props>((c, { page }) => {
  if (!page) return { title: "Drive de @caefisica", titleTemplate: "" };
  return { ...pageHead(page, new URL(c.req.url).origin), titleTemplate: "" };
});
