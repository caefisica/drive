import { sql } from "kysely";
import type { CloudEnv } from "void";

import { batch, db, reader } from "#src/server/platform/db";
import {
  chainKey,
  chainsQuery,
  chainUrl,
  driveBases,
  groupChains,
  rootsQuery,
  type Seed,
} from "#src/server/catalog/item-urls";

// The URL of each file, keyed by file ID, as search builds it for a match.
export async function itemUrls(
  files: Seed[],
  env: CloudEnv["Bindings"],
): Promise<Map<string, string>> {
  if (files.length === 0) {
    return new Map();
  }

  const seeds = db
    .selectFrom(sql<{ value: string }>`json_each(${JSON.stringify(files)})`.as("j"))
    .select([
      sql<string>`json_extract(j.value, '$.id')`.as("id"),
      sql<number>`json_extract(j.value, '$.driveIdx')`.as("driveIdx"),
    ]);

  const [rows, stored] = await batch(reader(env.DB), [chainsQuery(seeds), rootsQuery()]);
  const chains = groupChains(rows);
  const bases = driveBases(stored, env);

  return new Map(
    files.map(({ id, driveIdx }) => [
      id,
      chainUrl(bases.get(driveIdx)!, chains.get(chainKey(driveIdx, id))),
    ]),
  );
}
