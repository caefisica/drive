import type { CloudEnv } from "void";

// `id` keys every row, KV entry and password of the drive. `slug` names the drive in page URLs.
export type DriveConfig = {
  id: number;
  slug: string;
  name: string;
  kind?: "my_drive" | "shared_drive" | "folder";
  rootId: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

// Loader props expose only these drive fields.
export type DriveSummary = Pick<DriveConfig, "id" | "slug" | "name" | "kind">;

export function summarizeDrive({ id, slug, name, kind }: DriveConfig): DriveSummary {
  return { id, slug, name, kind };
}

type RawDriveConfig = Omit<DriveConfig, "id" | "slug"> & { id?: number; slug?: string };

// Page routes that a drive slug would shadow.
const RESERVED_SLUGS = new Set(["api", "assets", "search"]);

// "E.P. de Física" becomes "ep-de-fisica".
export function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/['.]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

// A slug of digits only would read as an old `/<id>/` URL, which pages redirect.
function checkDrives(drives: DriveConfig[]): void {
  const ids = new Set<number>();
  const slugs = new Set<string>();
  for (const drive of drives) {
    if (!isDriveIdx(drive.id))
      throw new Error(`DRIVES: id ${String(drive.id)} is not a whole number`);
    if (!/^[a-z0-9-]+$/.test(drive.slug) || /^\d+$/.test(drive.slug)) {
      throw new Error(`DRIVES: slug "${drive.slug}" needs a letter and only a-z, 0-9 and -`);
    }
    if (RESERVED_SLUGS.has(drive.slug)) throw new Error(`DRIVES: slug "${drive.slug}" is reserved`);
    if (ids.has(drive.id)) throw new Error(`DRIVES: id ${drive.id} is used twice`);
    if (slugs.has(drive.slug)) throw new Error(`DRIVES: slug "${drive.slug}" is used twice`);
    ids.add(drive.id);
    slugs.add(drive.slug);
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
  const drives = raw.map((d, position) => ({
    ...d,
    id: d.id ?? position,
    slug: d.slug ?? slugify(d.name),
  }));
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

export function getDriveBySlug(slug: string, env: CloudEnv["Bindings"]): DriveConfig | null {
  return getDrives(env).find((drive) => drive.slug === slug) ?? null;
}
