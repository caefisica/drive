import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";

import type { EmbedPage } from "#src/shared/view-models";
import { loadEmbed } from "#src/server/browse/embed";
import { isDriveId } from "#src/server/catalog/file-link";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const fileId = c.req.param("fileId") ?? "";
  if (!isDriveId(fileId)) return c.notFound();

  const embed = await loadEmbed(fileId, c.req.header("cookie"), c.env);
  if ("redirect" in embed) return c.redirect(embed.redirect, 302);
  return { embed, autoplay: c.req.query("autoplay") === "1" };
});

export const head = defineHead<{ embed: EmbedPage }>((_c, { embed }) => ({
  title: embed.file.name,
  meta: [{ name: "robots", content: "noindex" }],
}));
