import { sql } from "kysely";
import type { CloudEnv } from "void";

import { parseDriveIdx } from "#src/config";
import { batch, db, reader } from "#src/db";
import { PASSWORD_FILE } from "#src/integrations/google-drive";
import type { UnlockEntry } from "#src/services/crypto";
import { closedFolders, isHidden } from "#src/services/folder-access";
import { chainsQuery, chainUrl, groupChains, rootIds, rootsQuery } from "#src/services/item-urls";

// The trigram index matches nothing shorter.
export const MIN_QUERY_LENGTH = 3;

const MAX_RESULTS = 50;

// Matches read beyond the results, so the ones a closed folder hides can drop out. A search whose
// first matches are mostly hidden returns fewer than MAX_RESULTS.
const CANDIDATES = 200;

export type SearchHit = { id: string; driveIdx: number; name: string; url: string };

export type SearchRequest = { q: string; driveIdx: number | undefined };

// Reads the `q` and `d` parameters of a search URL, or names what is wrong with them.
export function parseSearchRequest(
  q: string | undefined,
  d: string | undefined,
): SearchRequest | { error: string } {
  const query = q?.trim() ?? "";
  if (query.length < MIN_QUERY_LENGTH) {
    return { error: `q must be at least ${MIN_QUERY_LENGTH} characters` };
  }
  if (d === undefined) return { q: query, driveIdx: undefined };

  const driveIdx = parseDriveIdx(d);
  if (driveIdx === null) return { error: "d must be a non-negative integer" };
  return { q: query, driveIdx };
}

// FTS5 reads a quoted string as one phrase, so the query's own operators and punctuation match
// literally. A quote inside it is doubled.
function phrase(q: string): string {
  return `"${q.replaceAll('"', '""')}"`;
}

// Searches file names across the index, or one drive of it, leaving out what a closed folder holds.
// The matches with the chains that give their URLs, the stored root IDs and the passwords come
// from D1 in one batch.
export async function searchIndex(
  { q, driveIdx }: SearchRequest,
  unlocked: UnlockEntry[],
  env: CloudEnv["Bindings"],
): Promise<SearchHit[]> {
  let matches = db
    .selectFrom("driveItemsFts")
    .innerJoin("driveItems as i", "i.seq", "driveItemsFts.rowid")
    .select(["i.id", "i.driveIdx"])
    .where(sql<boolean>`drive_items_fts match ${phrase(q)}`)
    .where("i.name", "!=", PASSWORD_FILE)
    .orderBy("i.name", (ob) => ob.collate("nocase"))
    .orderBy("i.id")
    .limit(CANDIDATES);

  if (driveIdx !== undefined) matches = matches.where("i.driveIdx", "=", driveIdx);

  const [rows, stored, passwords] = await batch(reader(env.DB), [
    chainsQuery(matches),
    rootsQuery(),
    db.selectFrom("folderPasswords").select(["driveIdx", "folderId"]),
  ]);

  const closed = closedFolders(passwords, stored, unlocked);
  const roots = rootIds(stored, env);

  return [...groupChains(rows).values()]
    .filter(
      (chain) =>
        !isHidden(
          closed,
          chain[0].driveIdx,
          chain.map((row) => row.parentId),
        ),
    )
    .map((chain) => {
      const { id, driveIdx: d, name } = chain[0];
      return { id, driveIdx: d, name, url: chainUrl(d, chain, roots.get(d) ?? null) };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
    .slice(0, MAX_RESULTS);
}
