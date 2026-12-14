import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { sql } from "kysely";
import type { CloudEnv } from "void";

import { getDrive, realRootId } from "#src/config";
import { batch, db, reader } from "#src/db";
import { FOLDER_MIME, PASSWORD_FILE } from "#src/integrations/google-drive";
import { parseUrlName, withUrlNames } from "#src/url-names";

export type ListedFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: number;
  modifiedTime?: string;
  urlName: string;
};

type Item = Omit<ListedFile, "urlName">;

type ItemRow = {
  id: string;
  name: string;
  mimeType: string;
  size: number | null;
  modifiedTime: number | null;
};

export type PathRead =
  | { status: "not-crawled" }
  | { status: "not-found" }
  | {
      status: "found";
      // Starts with the root as configured, which is the ID a folder password is stored under.
      ids: string[];
      // The IDs of `ids` that hold a folder password.
      protectedIds: string[];
      // The ID whose children the index holds: a shortcut's target, not the shortcut.
      finalId: string;
      // The last segment's file, null for the root.
      item: Item | null;
      // The folder the caller asked to list: `finalId`, or the folder that holds it.
      listing: ListedFile[] | null;
    };

// Walks the URL segments from the root, one recursion step per segment. A plain segment names a
// file only when no sibling shares its name, and a suffixed one names the file whose ID it
// carries: the rule `urlName` applies to a listing. Listings hide the password file, so no
// segment names it. A shortcut continues in its target. The walk stops at the first segment that
// names nothing, so it holds a row per segment only when the whole path resolves. The root row
// sits at position -1.
//
// The `root` alias of a My Drive starts from the ID the crawl stored, read in the same statement.
function walk(driveIdx: number, configuredRoot: string, segments: string[]) {
  const parsed = JSON.stringify(segments.map(parseUrlName));
  const root =
    configuredRoot === "root"
      ? db.selectFrom("syncState").select("rootId").where("driveIdx", "=", driveIdx)
      : sql<string>`${configuredRoot}`;

  return db
    .with("segs", (qb) =>
      qb
        .selectFrom(sql<{ key: number; value: string }>`json_each(${parsed})`.as("j"))
        .select([
          "j.key as pos",
          sql<string>`json_extract(j.value, '$.name')`.as("name"),
          sql<string | null>`json_extract(j.value, '$.id')`.as("sid"),
        ]),
    )
    .withRecursive("walk(pos, target, item)", (qb) =>
      qb
        .selectNoFrom([
          sql<number>`-1`.as("pos"),
          root.as("target"),
          sql<string | null>`null`.as("item"),
        ])
        // SQLite keeps the order of a CROSS JOIN. D1 has no table statistics, so an inner join
        // let the planner scan the whole drive and probe the walk for each row.
        .unionAll((eb) =>
          eb
            .selectFrom("walk as w")
            .crossJoin("segs as s")
            .crossJoin("driveItems as d")
            .where((w) => w("s.pos", "=", w("w.pos", "+", 1)))
            .where("d.driveIdx", "=", driveIdx)
            .whereRef("d.parentId", "=", "w.target")
            .whereRef("d.name", "=", "s.name")
            .where("d.name", "!=", PASSWORD_FILE)
            .where((w) =>
              w.or([
                w("d.id", "=", w.ref("s.sid")),
                w.and([
                  w("s.sid", "is", null),
                  w(
                    w
                      .selectFrom("driveItems as x")
                      .select((x) => x.fn.countAll<number>().as("n"))
                      .where("x.driveIdx", "=", driveIdx)
                      .whereRef("x.parentId", "=", "w.target")
                      .whereRef("x.name", "=", "s.name"),
                    "=",
                    1,
                  ),
                ]),
              ]),
            )
            .select([
              "s.pos",
              (s) => s.fn.coalesce("d.shortcutTargetId", "d.id").as("target"),
              "d.id as item",
            ]),
        ),
    );
}

const itemColumns = ["id", "name", "mimeType", "size", "modifiedTime"] as const;

// Numbers in names compare by value, so "2 Semestre" comes before "10 Semestre". SQLite has no
// such collation; the sort is stable, so names the collator calls equal keep the query's order.
const byName = new Intl.Collator("es", { numeric: true, sensitivity: "base" });

function naturalOrder(rows: ItemRow[]): ItemRow[] {
  const isFolder = (row: ItemRow) => row.mimeType === FOLDER_MIME;
  return rows.sort(
    (a, b) => Number(isFolder(b)) - Number(isFolder(a)) || byName.compare(a.name, b.name),
  );
}

function toItem(row: ItemRow): Item {
  return {
    id: row.id,
    name: row.name,
    mimeType: row.mimeType,
    size: row.size ?? undefined,
    modifiedTime: row.modifiedTime === null ? undefined : new Date(row.modifiedTime).toISOString(),
  };
}

// Pages read a drive only through the index and never ask Google. The crawl state, the walk, the
// passwords on the path and the listing go to D1 in one batch, so a page costs one round trip at
// any depth. A drive counts as crawled once its crawl has read every folder and its real root ID is
// stored.
//
// The whole folder is listed because a name is shared only in relation to every other file of the
// folder. A file page lists its parent, which gives the file's neighbours their URL names.
export async function readPath(
  driveIdx: number,
  segments: string[],
  env: CloudEnv["Bindings"],
  { list }: { list: "folder" | "parent" | "none" },
): Promise<PathRead> {
  const drive = getDrive(driveIdx, env);
  if (!drive) return { status: "not-found" };

  const steps = walk(driveIdx, drive.rootId, segments);

  const crawl = db
    .selectFrom("syncState")
    .select(["crawledAt", "rootId"])
    .where("driveIdx", "=", driveIdx);

  // The walk may stop early; the caller then answers not found, so extra rows do no harm.
  const passwords = steps
    .selectFrom("folderPasswords")
    .select("folderId")
    .where("driveIdx", "=", driveIdx)
    .where((eb) =>
      eb.or([
        eb("folderId", "=", drive.rootId),
        eb("folderId", "in", eb.selectFrom("walk").select("target").where("pos", ">=", 0)),
      ]),
    );

  const path = steps
    .selectFrom("walk as w")
    .leftJoin("driveItems as d", (join) =>
      join.onRef("d.id", "=", "w.item").on("d.driveIdx", "=", driveIdx),
    )
    .select(["w.target", ...itemColumns.map((column) => `d.${column}` as const)])
    .where("w.pos", ">=", 0)
    .orderBy("w.pos")
    .$narrowType<{ target: string }>();

  // A walk that stopped early has no row for the last segment, so its listing is empty. Folders
  // come first, then names without regard to case, then the newest file.
  const listing = steps
    .selectFrom("driveItems")
    .select(itemColumns)
    .where("driveIdx", "=", driveIdx)
    .where("parentId", "=", (eb) =>
      eb
        .selectFrom("walk")
        .select("target")
        .where("pos", "=", segments.length - (list === "parent" ? 2 : 1)),
    )
    .where("name", "!=", PASSWORD_FILE)
    .orderBy((eb) => eb("mimeType", "=", FOLDER_MIME), "desc")
    .orderBy("name", (ob) => ob.collate("nocase"))
    .orderBy("name")
    .orderBy("modifiedTime", "desc")
    .orderBy("id");

  const [[state], rows, locked, children] =
    list !== "none"
      ? await batch(reader(env.DB), [crawl, path, passwords, listing])
      : [...(await batch(reader(env.DB), [crawl, path, passwords])), null];

  const rootId = realRootId(drive, state?.rootId);
  if (!state?.crawledAt || !rootId) return { status: "not-crawled" };
  if (rows.length !== segments.length) return { status: "not-found" };

  const last = rows.at(-1);
  return {
    status: "found",
    ids: [drive.rootId, ...rows.map((row) => row.target)],
    protectedIds: locked.map((row) => row.folderId),
    finalId: last?.target ?? rootId,
    item: last ? toItem(last as ItemRow) : null,
    listing: children ? withUrlNames(naturalOrder(children as ItemRow[]).map(toItem)) : null,
  };
}

// A page for a drive that has no finished crawl. Void shows `pages/_error.vue` with this message.
// Void renders that page only for an exception without its own `res`, and renders it through the
// request's context, so the header goes on the context.
export function notCrawledError(c: Context): HTTPException {
  c.header("retry-after", "300");
  return new HTTPException(503, {
    message: "Este drive todavía se está leyendo. Vuelve a intentarlo en unos minutos.",
  });
}
