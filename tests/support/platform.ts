import { Miniflare, convertV4MiniflareOptions } from "miniflare";

import { applyMigrations } from "./migrations";

type Bindings = {
  DB: D1Database;
  KV: KVNamespace;
  UNLOCK_LIMITER: RateLimit;
  SHARE_LIMITER: RateLimit;
};

// The state lives on globalThis because the setup file resets the module registry between files.
const shared = globalThis as {
  __booted?: Promise<Bindings>;
  __bindings?: Bindings;
  __held?: Set<object>;
};
const held = (shared.__held ??= new Set());

// Miniflare frees a workerd object when the Node proxy for it is garbage-collected. workerd
// revives a call's arguments only after it reads the request body, so on a busy host the free can
// land first and the call fails with "AssertionError: false == true" in `Native`. A statement
// passed inline to `batch()` or `all()` is unreachable as soon as the call is sent. Every object
// the D1 binding returns is therefore held until the next file opens the platform.
function holding<T extends object>(target: T): T {
  return new Proxy(target, {
    get(object, key) {
      const value: unknown = Reflect.get(object, key);
      if (typeof value !== "function") return value;

      return (...args: unknown[]) => {
        const result: unknown = value.apply(object, args);
        if (typeof result !== "object" || result === null || result instanceof Promise) {
          return result;
        }
        held.add(result);

        return holding(result);
      };
    },
  });
}

function boot() {
  shared.__booted ??= (async () => {
    const mf = new Miniflare(
      convertV4MiniflareOptions({
        modules: true,
        script: "export default {}",
        compatibilityDate: "2026-08-30",
        d1Databases: ["DB"],
        kvNamespaces: ["KV"],
        ratelimits: {
          UNLOCK_LIMITER: { namespace_id: "1001", simple: { limit: 10, period: 60 } },
          SHARE_LIMITER: { namespace_id: "1002", simple: { limit: 30, period: 60 } },
        },
      }),
    );
    const env = (await mf.getBindings()) as unknown as Bindings;
    const bindings = { ...env, DB: holding(env.DB) };
    await applyMigrations(bindings.DB);

    // Never disposed: the worker process owns workerd and takes it down when it exits.
    return bindings;
  })();

  return shared.__booted;
}

async function clean({ DB, KV }: Bindings) {
  // A virtual table and its shadow tables refuse DELETE. Triggers on the content table empty them.
  const { results } = await DB.prepare(
    `SELECT name FROM sqlite_master t WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
       AND NOT EXISTS (SELECT 1 FROM sqlite_master v WHERE v.sql LIKE 'CREATE VIRTUAL TABLE%'
         AND (t.name = v.name OR t.name LIKE v.name || '\\_%' ESCAPE '\\'))`,
  ).all<{ name: string }>();
  await DB.batch(results.map(({ name }) => DB.prepare(`DELETE FROM \`${name}\``)));

  let cursor: string | undefined;
  do {
    const page = await KV.list({ cursor });
    await Promise.all(page.keys.map(({ name }) => KV.delete(name)));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
}

// Gives the calling file empty D1 tables and an empty KV namespace. The files run in one worker
// and share one proxy.
export async function openPlatform() {
  // The previous file's calls have settled, so its objects may be freed.
  held.clear();
  shared.__bindings = await boot();
  await clean(shared.__bindings);
}

export function bindings(): Bindings {
  if (!shared.__bindings) throw new Error("bindings() is available from beforeAll onwards");

  return shared.__bindings;
}
