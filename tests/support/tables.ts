import type { Insertable, Selectable } from "kysely";

import { all, batch, db, type Database } from "#src/server/platform/db";

type Table = keyof Database;

export function rowsOf<T extends Table>(
  d1: D1Database,
  table: T,
): Promise<Selectable<Database[T]>[]> {
  return all(d1, db.selectFrom(table as Table).selectAll()) as never;
}

export async function insertRows<T extends Table>(
  d1: D1Database,
  table: T,
  rows: Insertable<Database[T]> | Insertable<Database[T]>[],
): Promise<void> {
  await all(d1, db.insertInto(table).values(rows as never));
}

export async function clearTables(d1: D1Database, ...tables: Table[]): Promise<void> {
  await batch(
    d1,
    tables.map((table) => db.deleteFrom(table)),
  );
}
