import type { CloudEnv } from "void";

// `id` keys every row, KV entry and password of the drive, and names it in page URLs.
export type DriveConfig = {
  id: number;
  name: string;
  kind?: "my_drive" | "shared_drive" | "folder";
  rootId: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

// Loader props expose only these drive fields.
export type DriveSummary = Pick<DriveConfig, "id" | "name" | "kind">;

export function summarizeDrive({ id, name, kind }: DriveConfig): DriveSummary {
  return { id, name, kind };
}

type RawDriveConfig = Omit<DriveConfig, "id"> & { id?: number };

function checkDrives(drives: DriveConfig[]): void {
  const ids = new Set<number>();
  for (const drive of drives) {
    if (!isDriveIdx(drive.id))
      throw new Error(`DRIVES: id ${String(drive.id)} is not a whole number`);
    if (ids.has(drive.id)) throw new Error(`DRIVES: id ${drive.id} is used twice`);
    ids.add(drive.id);
  }
}

// A drive without an `id` takes its position, so a DRIVES list written before ids existed keeps
// the keys its rows were stored under.
function parseDrives(json: string): DriveConfig[] {
  let raw: RawDriveConfig[];
  try {
    raw = JSON.parse(json) as RawDriveConfig[];
  } catch {
    return [];
  }
  const drives = raw.map((d, position) => ({ ...d, id: d.id ?? position }));
  checkDrives(drives);
  return drives;
}

// An isolate serves many requests with the same DRIVES string, so it parses the string once.
let parsed: { json: string; drives: DriveConfig[] } | undefined;

export function getDrives(env: CloudEnv["Bindings"]): DriveConfig[] {
  if (parsed?.json !== env.DRIVES) {
    parsed = { json: env.DRIVES, drives: parseDrives(env.DRIVES) };
  }
  return parsed.drives;
}

// The real ID of a drive's root. Rows and change feeds hold it, never the `root` alias of a My
// Drive, so that alias needs the ID the crawl stored in `sync_state.root_id`.
export function realRootId(drive: DriveConfig, stored: string | null | undefined): string | null {
  return drive.rootId === "root" ? (stored ?? null) : drive.rootId;
}

// Reject values beyond the safe integer range because they cannot identify a drive reliably.
export function isDriveIdx(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

// Accept only the canonical form so each drive has one signed `d` value.
export function parseDriveIdx(value: string | undefined): number | null {
  if (value === undefined || !/^(0|[1-9]\d*)$/.test(value)) {
    return null;
  }

  const idx = Number(value);

  return isDriveIdx(idx) ? idx : null;
}

export function getDrive(id: number, env: CloudEnv["Bindings"]): DriveConfig | null {
  return getDrives(env).find((drive) => drive.id === id) ?? null;
}
