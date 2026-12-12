import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { FOLDER_MIME } from "#src/integrations/google-drive";
import { FakeDrive, file } from "#src/test-support/fake-drive";
import { bindings } from "#src/test-support/platform";
import { all, db } from "#src/db";
import { clearTables, insertRows } from "#src/test-support/tables";
import { crawlStep } from "./drive-sync";
import { readPath } from "./listing";
import { parseSearchRequest, searchIndex } from "./search";

vi.mock("void/queues", () => ({ queues: { crawl: { send: vi.fn(), sendBatch: vi.fn() } } }));

// D1 bills and caps the rows a query reads, and it keeps no table statistics, so its planner may
// pick a whole-drive scan where an index lookup exists. Each request here must read rows in
// proportion to its path and its answer. A scan of this drive reads its 3,100 rows or more, twenty
// times the budget.
const ROOT = "0ARoot";
const FOLDERS = 100;
const FILES_PER_FOLDER = 30;
const BUDGET = FILES_PER_FOLDER * 5;
const creds = { name: "d", clientId: "c", clientSecret: "s", refreshToken: "r" };

let env: Parameters<typeof readPath>[2];
let rowsRead = 0;

type Result = { meta?: { rows_read?: number } };

function counted<R extends Result | Result[]>(results: R): R {
  for (const result of [results].flat()) rowsRead += result.meta?.rows_read ?? 0;
  return results;
}

function meteredStatement(statement: D1PreparedStatement): D1PreparedStatement {
  return new Proxy(statement, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;
      if (typeof value !== "function") return value;
      if (key === "bind") {
        return (...args: unknown[]) => meteredStatement(value.apply(target, args));
      }
      if (key === "all" || key === "run") return async () => counted(await value.call(target));
      return value.bind(target);
    },
  });
}

// Adds up `meta.rows_read` of every statement run through the binding, a batch or a session.
function metered<T extends D1Database | D1DatabaseSession>(d1: T): T {
  return new Proxy(d1, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;
      if (typeof value !== "function") return value;
      if (key === "prepare") return (query: string) => meteredStatement(value.call(target, query));
      if (key === "batch") {
        return async (statements: D1PreparedStatement[]) =>
          counted(await value.call(target, statements));
      }
      if (key === "withSession") return (...args: unknown[]) => metered(value.apply(target, args));
      return value.bind(target);
    },
  });
}

async function rowsReadBy(action: () => Promise<unknown>): Promise<number> {
  rowsRead = 0;
  await action();
  return rowsRead;
}

beforeAll(async () => {
  const { DB } = bindings();
  await clearTables(DB, "driveItems", "syncState", "crawlPending");

  // Folder F<f> holds `notes <f> <i>.pdf` with ID F<f>-<i>. SQLite generates the rows, so the seed
  // is one statement whatever the drive's size.
  await DB.prepare(
    `WITH RECURSIVE f(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM f WHERE n + 1 < ?1),
       i(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM i WHERE n + 1 < ?2)
     INSERT INTO drive_items (id, drive_idx, parent_id, name, mime_type)
     SELECT 'F' || f.n, 0, ?3, 'Folder ' || f.n, ?4 FROM f
     UNION ALL
     SELECT 'F' || f.n || '-' || i.n, 0, 'F' || f.n, 'notes ' || f.n || ' ' || i.n || '.pdf',
       'application/pdf' FROM f, i`,
  )
    .bind(FOLDERS, FILES_PER_FOLDER, ROOT, FOLDER_MIME)
    .run();
  await insertRows(DB, "syncState", { driveIdx: 0, rootId: ROOT, crawledAt: 1, status: "idle" });
});

beforeEach(() => {
  env = {
    ...bindings(),
    DB: metered(bindings().DB),
    DRIVES: JSON.stringify([{ ...creds, kind: "shared_drive", rootId: ROOT }]),
  } as typeof env;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("rows read per request", () => {
  it("a folder page reads its path and its listing", async () => {
    const rows = await rowsReadBy(() => readPath(0, ["Folder 42"], env, { list: true }));

    expect(rows).toBeLessThan(BUDGET);
  });

  it("a file page reads its path", async () => {
    const rows = await rowsReadBy(() =>
      readPath(0, ["Folder 42", "notes 42 7.pdf"], env, { list: false }),
    );

    expect(rows).toBeLessThan(BUDGET);
  });

  it("a search reads its matches and their chains", async () => {
    const request = parseSearchRequest("notes 42 7", "0");
    if ("error" in request) throw new Error(request.error);
    const rows = await rowsReadBy(() => searchIndex(request, [], env));

    expect(rows).toBeLessThan(BUDGET);
  });

  it("a crawl step reads the rows of the folders it lists", async () => {
    const fake = new FakeDrive(ROOT);
    fake.install();
    fake.put(
      ...Array.from({ length: FILES_PER_FOLDER }, (_, i) =>
        file(`F42-${i}`, `notes 42 ${i}.pdf`, "F42"),
      ),
    );
    await all(
      env.DB,
      db.updateTable("syncState").set({ status: "crawling", epoch: 1 }).where("driveIdx", "=", 0),
    );
    await insertRows(env.DB, "crawlPending", { driveIdx: 0, folderId: "F42" });

    const rows = await rowsReadBy(() => crawlStep({ type: "step", driveIdx: 0, epoch: 1 }, env));
    const listed = await all(
      env.DB,
      db.selectFrom("driveItems").select("id").where("parentId", "=", "F42").where("epoch", "=", 1),
    );

    expect(listed).toHaveLength(FILES_PER_FOLDER);
    expect(rows).toBeLessThan(BUDGET);
  });
});
