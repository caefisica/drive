import { defineHandler } from "void";
import type { InferProps } from "void";
import { getDrives } from "#src/config";
import { notCrawledResponse } from "#src/services/listing";
import { loadPage } from "#src/services/page";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  if (getDrives(c.env).length === 0) return { type: "no-config" as const };

  const page = await loadPage(
    { driveIdx: 0, segments: [], isDirectory: true },
    "/",
    c.req.header("cookie"),
    c.env,
  );
  if (page.type === "not-found" || page.type === "not-crawled") return notCrawledResponse();
  return page;
});
