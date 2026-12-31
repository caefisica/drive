// oxlint-disable-next-line no-restricted-imports -- this module alone derives row types from the schema
import type { InferInsertModel, InferSelectModel, Table } from "drizzle-orm";
import {
  CamelCasePlugin,
  DummyDriver,
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type Compilable,
  type Generated,
} from "kysely";
import type { D1DatabaseSession } from "void/cloudflare";

import type { crawlPending, driveItems, folderPasswords, shareLinks, syncState } from "#db/schema";

// db/schema.ts stays the source of truth because Void generates the migrations from it. A column
// the insert model makes optional has a default or allows null, so an insert may omit it.
type Columns<T extends Table> = {
  [K in keyof InferSelectModel<T>]-?: {} extends Pick<
    InferInsertModel<T>,
    K & keyof InferInsertModel<T>
  >
    ? Generated<InferSelectModel<T>[K]>
    : InferSelectModel<T>[K];
};

export type Database = {
  driveItems: Columns<typeof driveItems>;
  crawlPending: Columns<typeof crawlPending>;
  syncState: Columns<typeof syncState>;
  folderPasswords: Columns<typeof folderPasswords>;
  shareLinks: Columns<typeof shareLinks>;
  // The FTS5 index of `drive_items.name`, which drizzle cannot declare. Its rowid is
  // `drive_items.seq`; the migration that creates it keeps it current with triggers.
  driveItemsFts: { rowid: number; name: string };
};

class CamelCase extends CamelCasePlugin {
  readonly row = (row: Record<string, unknown>) => this.mapRow(row);
}

const camelCase = new CamelCase();

// Kysely only builds SQL here. D1 runs it, because only the D1 binding can send several
// statements in one round trip.
export const db = new Kysely<Database>({
  dialect: {
    createAdapter: () => new SqliteAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (kysely) => new SqliteIntrospector(kysely),
    createQueryCompiler: () => new SqliteQueryCompiler(),
  },
  plugins: [camelCase],
});

type D1 = D1Database | D1DatabaseSession;

// A page or a search reads through this session, so D1 may answer from the nearest read replica.
// Such a read may trail the primary by a moment, which the index tolerates: the crawl and the
// change feed already make it trail Drive.
export function reader(d1: D1Database): D1DatabaseSession {
  return d1.withSession("first-unconstrained");
}

function prepare(d1: D1, query: Compilable): D1PreparedStatement {
  const { sql, parameters } = query.compile();

  return d1.prepare(sql).bind(...parameters);
}

type Rows<Q> = Q extends Compilable<infer O> ? O[] : never;

export async function all<O>(d1: D1, query: Compilable<O>): Promise<O[]> {
  const { results } = await prepare(d1, query).all<Record<string, unknown>>();

  return results.map(camelCase.row) as O[];
}

// Runs the queries in one round trip and one transaction.
export async function batch<const Q extends readonly Compilable[]>(
  d1: D1,
  queries: Q,
): Promise<{ -readonly [I in keyof Q]: Rows<Q[I]> }> {
  if (queries.length === 0) {
    return [] as never;
  }

  const results = await d1.batch<Record<string, unknown>>(queries.map((q) => prepare(d1, q)));

  return results.map(({ results: rows }) => rows.map(camelCase.row)) as never;
}
