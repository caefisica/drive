import type { CloudEnv } from "void";
import { getDrive, type DriveConfig } from "#src/config";

const TOKEN_BASE_URL = "https://oauth2.googleapis.com/token";
const FILES_BASE_URL = "https://www.googleapis.com/drive/v3/files";
const CHANGES_BASE_URL = "https://www.googleapis.com/drive/v3/changes";

export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: number;
  modifiedTime?: string;
  shortcutDetails?: { targetId: string; targetMimeType: string };
};

export const FOLDER_MIME = "application/vnd.google-apps.folder";

// The file that holds a folder's password. Listings, lookups, the index and search all skip it.
export const PASSWORD_FILE = ".password";

// A `drive` change is about a shared drive the account can see, and carries no `fileId`.
export type DriveChange = {
  changeType?: "file" | "drive";
  fileId?: string;
  removed: boolean;
  file?: DriveFile & { parents?: string[]; trashed?: boolean };
};

export type DriveChangesResult = {
  changes: DriveChange[];
  newStartPageToken?: string;
  nextPageToken?: string;
};

type CachedToken = { token: string; exp: number };

// Each isolate keeps a drive's token in memory, and concurrent requests share one load. KV carries
// the token across isolates, so a new isolate reads KV instead of asking Google. The memory key
// holds the refresh token, so changed credentials never reuse an old access token.
const tokens = new Map<string, Promise<CachedToken>>();

export async function getAccessToken(driveIdx: number, env: CloudEnv["Bindings"]): Promise<string> {
  const drive = getDrive(driveIdx, env);
  if (!drive) throw new Error(`Drive ${driveIdx} not configured`);

  const key = `${driveIdx}:${drive.refreshToken}`;
  const current = tokens.get(key);
  const held = await current?.catch(() => null);
  if (held && held.exp > Date.now()) return held.token;

  // Another request may have started a new load while this one waited on the old.
  let load = tokens.get(key);
  if (!load || load === current) {
    const started = loadAccessToken(drive, env);
    tokens.set(key, started);
    started.catch(() => {
      if (tokens.get(key) === started) tokens.delete(key);
    });
    load = started;
  }
  return (await load).token;
}

// The KV key names a digest of the refresh token, so new credentials for a drive never read the
// access token cached for the old ones. The digest keeps the refresh token itself out of KV.
export async function tokenCacheKey(drive: Pick<DriveConfig, "id" | "refreshToken">) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(drive.refreshToken),
  );
  const hex = [...new Uint8Array(digest).slice(0, 8)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `auth:${drive.id}:${hex}`;
}

async function loadAccessToken(
  drive: DriveConfig,
  env: CloudEnv["Bindings"],
): Promise<CachedToken> {
  const cacheKey = await tokenCacheKey(drive);
  const cached = await env.KV.get<CachedToken>(cacheKey, "json");
  if (cached && cached.exp > Date.now()) return cached;

  const res = await fetch(TOKEN_BASE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: drive.clientId,
      client_secret: drive.clientSecret,
      refresh_token: drive.refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!res.ok) throw new Error(`Token refresh failed: ${res.status}`);

  const { access_token, expires_in } = (await res.json()) as {
    access_token: string;
    expires_in: number;
  };
  const token = { token: access_token, exp: Date.now() + (expires_in - 60) * 1000 };
  await env.KV.put(cacheKey, JSON.stringify(token), { expirationTtl: expires_in - 60 });
  return token;
}

// Reads every child of the folders from Drive in one query, every page. A file names all its
// parents, which may include folders outside the set. A shortcut comes back as itself, with its
// `shortcutDetails`. Only the crawl calls this. Pages read the index.
export async function listChildren(
  driveIdx: number,
  folderIds: string[],
  env: CloudEnv["Bindings"],
): Promise<(DriveFile & { parents: string[] })[]> {
  const drive = getDrive(driveIdx, env);
  const token = await getAccessToken(driveIdx, env);
  const parents = folderIds.map((id) => `'${id}' in parents`).join(" or ");
  const query = `(${parents}) and name != '${PASSWORD_FILE}' and trashed = false`;
  const files: (DriveFile & { parents: string[] })[] = [];
  let pageToken: string | undefined;

  do {
    const url = new URL(FILES_BASE_URL);
    url.searchParams.set("q", query);
    url.searchParams.set(
      "fields",
      "nextPageToken,files(id,name,mimeType,size,modifiedTime,shortcutDetails,parents)",
    );
    url.searchParams.set("pageSize", "1000");
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("includeItemsFromAllDrives", "true");
    if (drive?.kind === "shared_drive") {
      url.searchParams.set("corpora", "drive");
      url.searchParams.set("driveId", drive.rootId);
    }
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Drive list failed: ${res.status}`);

    const page = (await res.json()) as {
      files: (DriveFile & { parents: string[] })[];
      nextPageToken?: string;
    };
    files.push(...page.files);
    pageToken = page.nextPageToken;
  } while (pageToken);

  return files;
}

// The real ID behind a configured root. Rows and change feeds hold that ID, never the `root` alias
// of a My Drive, so only that alias costs a request. The crawl stores the answer in `sync_state`.
export async function resolveFolderId(
  driveIdx: number,
  folderId: string,
  env: CloudEnv["Bindings"],
): Promise<string> {
  if (folderId !== "root") return folderId;

  const token = await getAccessToken(driveIdx, env);
  const res = await fetch(`${FILES_BASE_URL}/root?fields=id`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Root folder lookup failed: ${res.status}`);

  const { id } = (await res.json()) as { id: string };
  return id;
}

export async function getStartPageToken(
  driveIdx: number,
  env: CloudEnv["Bindings"],
): Promise<string> {
  const drive = getDrive(driveIdx, env);
  const token = await getAccessToken(driveIdx, env);
  const url = new URL(`${CHANGES_BASE_URL}/startPageToken`);
  url.searchParams.set("supportsAllDrives", "true");
  if (drive?.kind === "shared_drive") url.searchParams.set("driveId", drive.rootId);
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`startPageToken failed: ${res.status}`);
  const { startPageToken } = (await res.json()) as { startPageToken: string };
  return startPageToken;
}

export async function fetchChanges(
  driveIdx: number,
  pageToken: string,
  env: CloudEnv["Bindings"],
): Promise<DriveChangesResult> {
  const drive = getDrive(driveIdx, env);
  const token = await getAccessToken(driveIdx, env);
  const url = new URL(CHANGES_BASE_URL);
  url.searchParams.set("pageToken", pageToken);
  url.searchParams.set(
    "fields",
    "nextPageToken,newStartPageToken,changes(changeType,fileId,removed,file(id,name,mimeType,size,modifiedTime,shortcutDetails,parents,trashed))",
  );
  url.searchParams.set("pageSize", "1000");
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("includeItemsFromAllDrives", "true");
  if (drive?.kind === "shared_drive") url.searchParams.set("driveId", drive.rootId);

  const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Changes failed: ${res.status}`);
  return res.json() as Promise<DriveChangesResult>;
}

export const WORKSPACE_EXPORT: Record<string, string> = {
  "application/vnd.google-apps.document":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.google-apps.spreadsheet":
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.google-apps.presentation":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.google-apps.drawing": "image/svg+xml",
};

export const WORKSPACE_EXTENSION: Record<string, string> = {
  "application/vnd.google-apps.document": ".docx",
  "application/vnd.google-apps.spreadsheet": ".xlsx",
  "application/vnd.google-apps.presentation": ".pptx",
  "application/vnd.google-apps.drawing": ".svg",
};

export function isWorkspaceFile(mimeType: string): boolean {
  return Object.hasOwn(WORKSPACE_EXPORT, mimeType);
}

const PDF_PREVIEW = new Set([
  "application/vnd.google-apps.document",
  "application/vnd.google-apps.spreadsheet",
  "application/vnd.google-apps.presentation",
]);

export function hasPdfPreview(mimeType: string): boolean {
  return PDF_PREVIEW.has(mimeType);
}

export type ExportFormat = "office" | "pdf";

function exportTarget(mimeType: string, format: ExportFormat) {
  if (format === "pdf") {
    return hasPdfPreview(mimeType) ? { mimeType: "application/pdf", extension: ".pdf" } : null;
  }
  const target = WORKSPACE_EXPORT[mimeType];
  return target ? { mimeType: target, extension: WORKSPACE_EXTENSION[mimeType] } : null;
}

// A file's bytes as Drive answers them. A `range` passes through, so the answer may be a 206.
export async function fetchFileMedia(
  driveIdx: number,
  fileId: string,
  env: CloudEnv["Bindings"],
  range?: string,
): Promise<Response> {
  const token = await getAccessToken(driveIdx, env);
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (range) headers.Range = range;
  return fetch(`${FILES_BASE_URL}/${fileId}?alt=media&supportsAllDrives=true`, { headers });
}

export type WorkspaceExport =
  | { status: "ok"; name: string; mimeType: string; extension: string; body: Response["body"] }
  | { status: "not-found" | "not-exportable" | "failed" };

// A Workspace document converted to its Office or SVG form, or to a PDF for its preview.
// Drive refuses to export a file larger than 10 MB, which answers "failed".
export async function exportWorkspaceFile(
  driveIdx: number,
  fileId: string,
  env: CloudEnv["Bindings"],
  format: ExportFormat = "office",
): Promise<WorkspaceExport> {
  const token = await getAccessToken(driveIdx, env);
  const headers = { Authorization: `Bearer ${token}` };

  const meta = await fetch(
    `${FILES_BASE_URL}/${fileId}?fields=name,mimeType&supportsAllDrives=true`,
    { headers },
  );
  if (!meta.ok) return { status: "not-found" };

  const { name, mimeType } = (await meta.json()) as { name: string; mimeType: string };
  const target = exportTarget(mimeType, format);
  if (!target) return { status: "not-exportable" };

  const exported = await fetch(
    `${FILES_BASE_URL}/${fileId}/export?mimeType=${encodeURIComponent(target.mimeType)}`,
    { headers },
  );
  if (!exported.ok) return { status: "failed" };

  return { status: "ok", name, ...target, body: exported.body };
}
