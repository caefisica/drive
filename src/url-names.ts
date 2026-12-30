// Drive allows many files of one name in a folder, so a non-unique name carries its file ID.
// Nothing is stored. These functions turn the names on the way to a file into its URL, and back.
const SUFFIX = /^([\s\S]*) \(dupID: ([^)]+)\)$/;

// A name that already looks like a suffixed one is suffixed too. Every URL that ends in a suffix
// then parses to exactly one file, and every plain URL names a file that has no suffix to parse.
export function urlName(name: string, id: string, sharedWithSibling: boolean): string {
  return sharedWithSibling || SUFFIX.test(name) ? `${name} (dupID: ${id})` : name;
}

// `files` must be every file of one folder: a name is shared only if two of them carry it.
export function withUrlNames<T extends { id: string; name: string }>(
  files: T[],
): Array<T & { urlName: string }> {
  const counts = new Map<string, number>();

  for (const file of files) {
    counts.set(file.name, (counts.get(file.name) ?? 0) + 1);
  }

  return files.map((file) => ({
    ...file,
    urlName: urlName(file.name, file.id, (counts.get(file.name) ?? 0) > 1),
  }));
}

// `id` is null for a plain name, which names a file only when no sibling shares it.
export function parseUrlName(segment: string): { name: string; id: string | null } {
  const match = SUFFIX.exec(segment);

  return match ? { name: match[1], id: match[2] } : { name: segment, id: null };
}

function encodeUrlPath(segments: string[], isFolder: boolean): string {
  return `/${segments.map(encodeURIComponent).join("/")}${isFolder || segments.length === 0 ? "/" : ""}`;
}

// URL syntax splits path segments before percent-decoding them. The inverse does the same, so an
// encoded slash stays inside its segment and decoding happens exactly once.
export function parseUrlPath(raw: string): { segments: string[]; isFolder: boolean } | null {
  if (!raw.startsWith("/")) return null;

  const encoded = raw.replace(/^\//, "").split("/").filter(Boolean);
  const segments: string[] = [];
  for (const segment of encoded) {
    try {
      segments.push(decodeURIComponent(segment));
    } catch {
      return null;
    }
  }

  return { segments, isFolder: raw.endsWith("/") || segments.length === 0 };
}

export function urlPath(driveId: number, urlNames: string[], isFolder: boolean): string {
  return encodeUrlPath([String(driveId), ...urlNames], isFolder || urlNames.length === 0);
}
