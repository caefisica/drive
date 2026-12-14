import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));

// Miniflare files a local database under a hash of its id, so the id must be the one in
// void.lock.json that `vp dev` uses, or the row lands in a database nothing reads.
function databaseId(): string {
  const lock = JSON.parse(readFileSync(join(projectRoot, "void.lock.json"), "utf8")) as {
    resolved?: { d1_databases?: Array<{ binding: string; database_id: string }> };
  };
  const id = lock.resolved?.d1_databases?.find((d1) => d1.binding === "DB")?.database_id;

  if (!id) throw new Error("void.lock.json names no D1 database for the DB binding");
  return id;
}

/**
 * Opens the local database that `vp dev` serves from `persistTo` (relative to the project root,
 * `.void` by default), runs `use` on it, and shuts workerd down.
 */
export async function withLocalD1<T>(
  persistTo: string | undefined,
  use: (db: D1Database) => Promise<T>,
): Promise<T> {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default {}",
      d1Databases: { DB: databaseId() },
      // Void keeps each resource kind under v3, as Wrangler did.
      resourcePersistencePath: join(resolve(projectRoot, persistTo ?? ".void"), "v3"),
    }),
  );

  try {
    return await use((await mf.getD1Database("DB")) as unknown as D1Database);
  } finally {
    await mf.dispose();
  }
}

/** Runs `sql` on the deployed database with the cf CLI, which reads the Cloudflare credentials. */
export function executeRemoteD1(sql: string, params: string[]) {
  // A raw body, because cf would read a parameter that starts with a dash as a flag.
  const body = JSON.stringify({ sql, params });
  const cf = spawnSync("cf", ["d1", "query", databaseId(), "--body", body], {
    cwd: projectRoot,
    stdio: ["ignore", "inherit", "inherit"],
  });

  if (cf.error) throw new Error(`cf could not start: ${cf.error.message}`);
  if (cf.status !== 0) throw new Error("cf could not run the statement on D1");
}
