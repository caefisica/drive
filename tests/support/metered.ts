import type { D1DatabaseSession } from "void/cloudflare";

// D1 bills `meta.rows_read` and `meta.rows_written` of every statement. A meter adds them up over
// every statement run through the binding, a batch or a session.
export type Meter = { rowsRead: number; rowsWritten: number };

type Result = { meta?: { rows_read?: number; rows_written?: number } };

export function metered<T extends D1Database | D1DatabaseSession>(d1: T, meter: Meter): T {
  const counted = <R extends Result | Result[]>(results: R): R => {
    for (const result of [results].flat()) {
      meter.rowsRead += result.meta?.rows_read ?? 0;
      meter.rowsWritten += result.meta?.rows_written ?? 0;
    }
    return results;
  };

  const statement = (target: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(target, {
      get(object, key) {
        const value = Reflect.get(object, key) as unknown;
        if (typeof value !== "function") return value;
        if (key === "bind") return (...args: unknown[]) => statement(value.apply(object, args));
        if (key === "all" || key === "run") return async () => counted(await value.call(object));
        return value.bind(object);
      },
    });

  return new Proxy(d1, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;
      if (typeof value !== "function") return value;
      if (key === "prepare") return (query: string) => statement(value.call(target, query));
      if (key === "batch") {
        return async (statements: D1PreparedStatement[]) =>
          counted(await value.call(target, statements));
      }
      if (key === "withSession") {
        return (...args: unknown[]) => metered(value.apply(target, args), meter);
      }
      return value.bind(target);
    },
  });
}
