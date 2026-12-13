import { sql } from "kysely";
import type { CloudEnv } from "void";

import { getDrive, getDriveBySlug, parseDriveIdx } from "#src/config";
import { batch, db, reader } from "#src/db";
import { type FileKind, getFileKind } from "#src/file-kind";
import { PASSWORD_FILE } from "#src/integrations/google-drive";
import type { UnlockEntry } from "#src/services/crypto";
import { closedFolders, isHidden } from "#src/services/folder-access";
import {
  chainsQuery,
  chainUrl,
  driveBases,
  groupChains,
  rootsQuery,
} from "#src/services/item-urls";

// The trigram index matches nothing shorter.
export const MIN_QUERY_LENGTH = 3;

const MAX_RESULTS = 50;

// Matches read beyond the results, so the ones a closed folder hides can drop out. A search whose
// first matches are mostly hidden returns fewer than MAX_RESULTS.
const CANDIDATES = 200;

// `folder` names the folders from the drive root down to the hit, joined by " / ".
export type SearchHit = {
  id: string;
  driveIdx: number;
  name: string;
  kind: FileKind;
  size: number | null;
  folder: string;
  url: string;
};

// `more` is true when matches beyond the returned hits exist.
export type SearchResult = { hits: SearchHit[]; more: boolean };

// A name matches when it holds every phrase, in any order. `driveIdx` limits the search to one
// drive.
export type SearchRequest = { q: string; phrases: string[]; driveIdx: number | undefined };

// Splits a query into the phrases the trigram index can match. A word shorter than three characters
// joins its neighbour, so "Física 3" stays one phrase where the index alone would drop the "3".
function phrasesOf(query: string): string[] {
  const phrases: string[] = [];
  let pending = "";
  for (const word of query.split(/\s+/).filter(Boolean)) {
    if (word.length < MIN_QUERY_LENGTH && phrases.length > 0 && !pending) {
      phrases[phrases.length - 1] += ` ${word}`;
      continue;
    }
    const phrase = pending ? `${pending} ${word}` : word;
    if (phrase.length < MIN_QUERY_LENGTH) pending = phrase;
    else {
      phrases.push(phrase);
      pending = "";
    }
  }
  return phrases;
}

// Reads the `q` and `d` parameters of a search URL, or names what is wrong with them. `d` is a
// drive's slug, as pages link it, or its id.
export function parseSearchRequest(
  q: string | undefined,
  d: string | undefined,
  env: CloudEnv["Bindings"],
): SearchRequest | { error: string } {
  const query = q?.trim() ?? "";
  const phrases = phrasesOf(query);
  if (phrases.length === 0) {
    return { error: `q must be at least ${MIN_QUERY_LENGTH} characters` };
  }
  if (!d) return { q: query, phrases, driveIdx: undefined };

  const id = parseDriveIdx(d);
  const drive = id === null ? getDriveBySlug(d, env) : getDrive(id, env);
  if (!drive) return { error: "d names no configured drive" };
  return { q: query, phrases, driveIdx: drive.id };
}

// FTS5 reads a quoted string as one phrase, so its own operators and punctuation match literally,
// and joins phrases with AND. A quote inside a phrase is doubled.
function ftsQuery(phrases: string[]): string {
  return phrases.map((phrase) => `"${phrase.replaceAll('"', '""')}"`).join(" ");
}

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

// Ranks a name for display: more terms that start a word first, then shorter names, which hold
// less besides the query. FTS5's rank already chose which matches are read.
function relevance(terms: string[]): (a: SearchHit, b: SearchHit) => number {
  const starts = terms.map((term) => {
    const escaped = fold(term).replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}`, "u");
  });
  const score = (name: string) => starts.filter((start) => start.test(fold(name))).length;
  return (a, b) =>
    score(b.name) - score(a.name) ||
    a.name.length - b.name.length ||
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

// Searches file names across the index, or one drive of it, leaving out what a closed folder holds.
// The matches with the chains that give their URLs, the stored root IDs and the passwords come
// from D1 in one batch.
export async function searchIndex(
  { phrases, driveIdx }: SearchRequest,
  unlocked: UnlockEntry[],
  env: CloudEnv["Bindings"],
): Promise<SearchResult> {
  let matches = db
    .selectFrom("driveItemsFts")
    .innerJoin("driveItems as i", "i.seq", "driveItemsFts.rowid")
    .select(["i.id", "i.driveIdx"])
    .where(sql<boolean>`drive_items_fts match ${ftsQuery(phrases)}`)
    .where("i.name", "!=", PASSWORD_FILE)
    .orderBy(sql`drive_items_fts.rank`)
    .orderBy("i.id")
    .limit(CANDIDATES);

  if (driveIdx !== undefined) matches = matches.where("i.driveIdx", "=", driveIdx);

  const [rows, stored, passwords] = await batch(reader(env.DB), [
    chainsQuery(matches),
    rootsQuery(),
    db.selectFrom("folderPasswords").select(["driveIdx", "folderId"]),
  ]);

  const closed = closedFolders(passwords, stored, unlocked);
  const bases = driveBases(stored, env);

  const chains = groupChains(rows);
  const visible = [...chains.values()]
    .filter(
      (chain) =>
        bases.has(chain[0].driveIdx) &&
        !isHidden(
          closed,
          chain[0].driveIdx,
          chain.map((row) => row.parentId),
        ),
    )
    .map((chain): SearchHit => {
      const { id, driveIdx: d, name, mimeType, size } = chain[0];
      const folder = chain
        .slice(1)
        .map((row) => row.name)
        .reverse()
        .join(" / ");
      const url = chainUrl(bases.get(d)!, chain);
      return { id, driveIdx: d, name, kind: getFileKind(mimeType), size, folder, url };
    })
    .sort(relevance(phrases));

  return {
    hits: visible.slice(0, MAX_RESULTS),
    more: visible.length > MAX_RESULTS || chains.size === CANDIDATES,
  };
}
