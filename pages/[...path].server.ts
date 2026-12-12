import { defineHandler } from "void";
import type { InferProps } from "void";
import { notCrawledResponse } from "#src/services/listing";
import { loadPage, parsePagePath } from "#src/services/page";
import { serveStaticFile } from "#src/services/static-files";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const raw = c.req.param("path") ?? "";
  const request = parsePagePath(raw);
  if (!request) return serveStaticFile(c.req.raw, c.env.ASSETS);

  const page = await loadPage(request, raw, c.req.header("cookie"), c.env);
  if (page.type === "not-crawled") return notCrawledResponse();
  if (page.type === "not-found") return c.json({ error: "not found" }, 404);
  return page;
});
