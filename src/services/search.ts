import { sql } from "kysely";
import type { CloudEnv } from "void";

import { getDrives } from "#src/config";
import { all, db } from "#src/db";
import { PASSWORD_FILE } from "#src/integrations/google-drive";
import type { UnlockEntry } from "#src/services/crypto";
import { listClosedFolders } from "#src/services/folder-access";
import { chainsQuery, chainUrl, groupChains, rootIdsOf } from "#src/services/item-urls";

const MAX_RESULTS = 50;

export type SearchHit = { id: string; driveIdx: number; name: string; url: string };

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

// The files under a closed folder, matched within their drive because IDs are not globally unique.
function hiddenQuery(closed: UnlockEntry[]) {
  return db
    .withRecursive("hidden(id, driveIdx)", (qb) =>
      qb
        .selectFrom(sql<{ value: string }>`json_each(${JSON.stringify(closed)})`.as("j"))
        .innerJoin("driveItems as i", (join) =>
          join
            .on("i.driveIdx", "=", sql<number>`json_extract(j.value, '$.d')`)
            .on("i.parentId", "=", sql<string>`json_extract(j.value, '$.f')`),
        )
        .select(["i.id", "i.driveIdx"])
        .unionAll((eb) =>
          eb
            .selectFrom("driveItems as c")
            .innerJoin("hidden as h", (join) =>
              join.onRef("c.parentId", "=", "h.id").onRef("c.driveIdx", "=", "h.driveIdx"),
            )
            .select(["c.id", "c.driveIdx"]),
        ),
    )
    .selectFrom("hidden")
    .select("id");
}

// Searches file names across the index, or one drive of it, leaving out what a closed folder holds.
// The password lookups and root IDs come from KV in one round; the matches and the chains that
// give their URLs come from D1 in one statement.
export async function searchIndex(
  q: string,
  driveIdx: number | undefined,
  unlocked: UnlockEntry[],
  env: CloudEnv["Bindings"],
): Promise<SearchHit[]> {
  const drives = getDrives(env);
  const driveIdxs = driveIdx === undefined ? drives.map((d) => d.idx) : [driveIdx];

  const [closed, roots] = await Promise.all([
    listClosedFolders(driveIdxs, unlocked, env),
    rootIdsOf(driveIdxs, env),
  ]);
  const closedDrives = closed.filter(({ d, f }) => f === drives[d]?.rootId).map(({ d }) => d);

  let matches = db
    .selectFrom("driveItems")
    .select(["id", "driveIdx"])
    .where(sql<boolean>`${sql.ref("name")} like ${`%${escapeLike(q)}%`} escape '\\'`)
    .where("name", "!=", PASSWORD_FILE)
    .orderBy("name", (ob) => ob.collate("nocase"))
    .orderBy("id")
    .limit(MAX_RESULTS);

  if (driveIdx !== undefined) matches = matches.where("driveIdx", "=", driveIdx);
  if (closedDrives.length > 0) matches = matches.where("driveIdx", "not in", closedDrives);
  if (closed.length > 0) matches = matches.where("id", "not in", hiddenQuery(closed));

  const chains = groupChains(await all(env.DB, chainsQuery(matches)));

  return [...chains.values()]
    .map((chain) => {
      const { id, driveIdx: d, name } = chain[0];
      return { id, driveIdx: d, name, url: chainUrl(d, chain, roots.get(d) ?? null) };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}
