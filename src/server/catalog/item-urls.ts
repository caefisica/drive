import { sql, type SelectQueryBuilder } from "kysely";
import type { CloudEnv } from "void";

import { getDrives, realRootId } from "#src/server/platform/config";
import { db } from "#src/server/platform/db";
import { FOLDER_MIME } from "#src/shared/drive";
import { urlName, urlPath } from "#src/shared/url-names";

// Drive nests folders far less deeply. The bound keeps a parent cycle in the index from looping.
const MAX_DEPTH = 100;

export type Seed = { id: string; driveIdx: number };

// A row of a file's chain: the file itself at depth 0, then each parent up to the top of the index.
export type ChainRow = Seed & {
  origin: string;
  parentId: string | null;
  name: string;
  mimeType: string;
  size: number | null;
  // Whether another file of the same folder carries the name, the test the path walk makes
  // before it resolves a plain name. SQLite answers 0 or 1.
  shared: number;
};

// The seeds may read from a table function or a CTE of their own, which the database type lacks.
// oxlint-disable-next-line typescript/no-explicit-any
type SeedQuery = SelectQueryBuilder<any, any, Seed>;

// Reads the chain of every file the seed query selects, ordered by file and depth.
export function chainsQuery(seeds: SeedQuery) {
  return db
    .with("seeds", () => seeds)
    .withRecursive("chain(origin, depth, id, parentId, name, mimeType, size, driveIdx)", (qb) =>
      qb
        .selectFrom("seeds as s")
        .innerJoin("driveItems as i", (join) =>
          join.onRef("i.driveIdx", "=", "s.driveIdx").onRef("i.id", "=", "s.id"),
        )
        .select([
          "i.id as origin",
          sql<number>`0`.as("depth"),
          "i.id",
          "i.parentId",
          "i.name",
          "i.mimeType",
          "i.size",
          "i.driveIdx",
        ])
        .unionAll((eb) =>
          eb
            .selectFrom("chain as c")
            .innerJoin("driveItems as p", (join) =>
              join.onRef("p.driveIdx", "=", "c.driveIdx").onRef("p.id", "=", "c.parentId"),
            )
            .where("c.depth", "<", MAX_DEPTH)
            .select([
              "c.origin",
              (c) => c("c.depth", "+", 1).as("depth"),
              "p.id",
              "p.parentId",
              "p.name",
              "p.mimeType",
              "p.size",
              "p.driveIdx",
            ]),
        ),
    )
    .selectFrom("chain")
    .select(["origin", "id", "parentId", "name", "mimeType", "size", "driveIdx"])
    .select((eb) =>
      eb
        .exists(
          eb
            .selectFrom("driveItems as x")
            .select(sql`1`.as("one"))
            .whereRef("x.driveIdx", "=", "chain.driveIdx")
            .whereRef("x.parentId", "=", "chain.parentId")
            .whereRef("x.name", "=", "chain.name")
            .whereRef("x.id", "!=", "chain.id"),
        )
        .as("shared"),
    )
    .orderBy("driveIdx")
    .orderBy("origin")
    .orderBy("depth")
    .$castTo<ChainRow>();
}

// The root ID each crawl stored, read in the same batch as the chains.
export function rootsQuery() {
  return db.selectFrom("syncState").select(["driveIdx", "rootId"]);
}

// What a link into one drive starts from. `root` is the ID Drive reports as the parent of the
// drive's top-level files.
export type DriveBase = { id: number; root: string | null };

// The base of every configured drive, keyed by drive id. Links never ask Google: without a stored
// root ID the links of that drive point at the drive.
export function driveBases(
  rows: { driveIdx: number; rootId: string | null }[],
  env: CloudEnv["Bindings"],
): Map<number, DriveBase> {
  const stored = new Map(rows.map((row) => [row.driveIdx, row.rootId]));
  return new Map(
    getDrives(env).map((drive) => [
      drive.id,
      { id: drive.id, root: realRootId(drive, stored.get(drive.id)) },
    ]),
  );
}

// Groups chain rows by the file they start from, keyed by `chainKey`.
export function groupChains(rows: ChainRow[]): Map<string, ChainRow[]> {
  return Map.groupBy(rows, (row) => chainKey(row.driveIdx, row.origin));
}

// File IDs are unique only within a drive.
export function chainKey(driveIdx: number, id: string): string {
  return `${driveIdx}:${id}`;
}

// The browse path of a file, or null when its chain does not reach the root or the root ID is
// unknown. Each segment is the URL name the folder's listing gives the same file.
export function chainPath({ id, root }: DriveBase, chain: ChainRow[] | undefined): string | null {
  if (!chain || !root || chain.at(-1)?.parentId !== root) return null;

  const names = chain.map((row) => urlName(row.name, row.id, row.shared === 1)).reverse();

  return urlPath(id, names, chain[0].mimeType === FOLDER_MIME);
}

// Like `chainPath`, but a file without a path links to the drive itself.
export function chainUrl(base: DriveBase, chain: ChainRow[] | undefined): string {
  return chainPath(base, chain) ?? urlPath(base.id, [], true);
}
