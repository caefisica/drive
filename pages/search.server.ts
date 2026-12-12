import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";

import { getDrives } from "#src/config";
import { getUnlockedFolders } from "#src/services/folder-access";
import { MIN_QUERY_LENGTH, parseSearchRequest, searchIndex } from "#src/services/search";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const q = c.req.query("q")?.trim() ?? "";
  const request = parseSearchRequest(q, c.req.query("d"));
  if ("error" in request) {
    const error =
      q.length < MIN_QUERY_LENGTH
        ? `Escribe al menos ${MIN_QUERY_LENGTH} caracteres para buscar.`
        : "La búsqueda no es válida.";
    return { q, error, hits: [], more: false };
  }

  const unlocked = await getUnlockedFolders(c.req.header("cookie"), c.env.UNLOCK_SECRET);
  const drives = getDrives(c.env);
  const { hits, more } = await searchIndex(request, unlocked, c.env);

  return {
    q,
    error: null,
    hits: hits.map((hit) => ({
      ...hit,
      driveName: drives[hit.driveIdx]?.name ?? `drive ${hit.driveIdx}`,
    })),
    more,
  };
});

export const head = defineHead<Props>((_c, props) => ({
  title: props.q ? `Buscar: ${props.q}` : "Buscar",
}));
