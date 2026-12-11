import { FOLDER_MIME } from "#src/integrations/google-drive";

export type FileKind =
  | "folder"
  | "video"
  | "audio"
  | "image"
  | "pdf"
  | "code"
  | "markdown"
  | "document"
  | "archive"
  | "other";

const ARCHIVES = new Set([
  "application/zip",
  "application/x-rar-compressed",
  "application/x-7z-compressed",
  "application/x-tar",
  "application/gzip",
]);

// How a page shows a file: which viewer, or which icon in a listing.
export function getFileKind(mimeType: string): FileKind {
  if (mimeType === FOLDER_MIME) return "folder";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType === "text/markdown" || mimeType === "text/x-markdown") return "markdown";
  if (
    mimeType.startsWith("text/") ||
    mimeType === "application/json" ||
    mimeType === "application/xml"
  )
    return "code";
  if (mimeType.startsWith("application/vnd.google-apps.")) return "document";
  if (ARCHIVES.has(mimeType)) return "archive";
  return "other";
}
