import { sql, type SelectQueryBuilder } from "kysely";
import type { CloudEnv } from "void";

import { getDrive, realRootId } from "#src/config";
import { db } from "#src/db";
import { FOLDER_MIME } from "#src/integrations/google-drive";
import { urlName, urlPath } from "#src/url-names";

// Drive nests folders far less deeply. The bound keeps a parent cycle in the index from looping.
const MAX_DEPTH = 100;

export type Seed = { id: string; driveIdx: number };

// A row of a file's chain: the file itself at depth 0, then each parent up to the top of the index.
export type ChainRow = Seed & {
  origin: string;
  parentId: string | null;
  name: string;
  mimeType: string;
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
    .withRecursive("chain(origin, depth, id, parentId, name, mimeType, driveIdx)", (qb) =>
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
              "p.driveIdx",
            ]),
        ),
    )
    .selectFrom("chain")
    .select(["origin", "id", "parentId", "name", "mimeType", "driveIdx"])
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

// The ID Drive reports as the parent of each drive's top-level files. Links never ask Google:
// without a stored root ID the links of that drive point at the drive.
export function rootIds(
  rows: { driveIdx: number; rootId: string | null }[],
  env: CloudEnv["Bindings"],
): Map<number, string | null> {
  return new Map(
    rows.map(({ driveIdx, rootId }) => {
      const drive = getDrive(driveIdx, env);
      return [driveIdx, drive ? realRootId(drive, rootId) : null];
    }),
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

// A file whose chain does not reach the root, or whose root ID is unknown, links to the drive
// itself. Each segment is the URL name the folder's listing gives the same file.
export function chainUrl(driveIdx: number, chain: ChainRow[] | undefined, root: string | null) {
  if (!chain || !root || chain.at(-1)?.parentId !== root) {
    return urlPath(driveIdx, [], true);
  }

  const names = chain.map((row) => urlName(row.name, row.id, row.shared === 1)).reverse();

  return urlPath(driveIdx, names, chain[0].mimeType === FOLDER_MIME);
}
