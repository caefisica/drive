import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";

import { getDrive } from "#src/server/platform/config";
import { getUnlockedFolders } from "#src/server/access/folder-access";
import { MIN_QUERY_LENGTH, parseSearchRequest, searchIndex } from "#src/server/search/search";

export type Props = InferProps<typeof loader>;

// Every return carries the same keys: Void fixes a page's props from the first render.
export const loader = defineHandler(async (c) => {
  const q = c.req.query("q")?.trim() ?? "";
  // The header form scopes a search by the first segment of the path on screen, which on a
  // not-found page names no drive. That search runs across every drive instead of failing.
  const d = c.req.query("d");
  const scoped = parseSearchRequest(q, d, c.env);
  const request = "error" in scoped && d ? parseSearchRequest(q, undefined, c.env) : scoped;
  if ("error" in request) {
    const error =
      q.length < MIN_QUERY_LENGTH
        ? `Escribe al menos ${MIN_QUERY_LENGTH} caracteres para buscar.`
        : "La búsqueda no es válida.";
    return { q, error, scope: null, hits: [], more: false };
  }

  const unlocked = await getUnlockedFolders(c.req.header("cookie"), c.env.UNLOCK_SECRET);
  const { hits, more } = await searchIndex(request, unlocked, c.env);
  const scope = request.driveIdx === undefined ? null : getDrive(request.driveIdx, c.env);

  return {
    q,
    error: null,
    scope: scope ? { name: scope.name } : null,
    hits: hits.map((hit) => ({
      ...hit,
      driveName: getDrive(hit.driveIdx, c.env)?.name ?? "",
    })),
    more,
  };
});

export const head = defineHead<Props>((_c, props) => ({
  title: props.q ? `Buscar: ${props.q}` : "Buscar",
}));
