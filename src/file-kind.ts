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
  | "office"
  | "archive"
  | "other";

const ARCHIVES = new Set([
  "application/zip",
  "application/x-rar-compressed",
  "application/x-7z-compressed",
  "application/x-tar",
  "application/gzip",
]);

// The largest file Microsoft's Office viewer opens, per format: 10 MB for Word and PowerPoint, 5 MB
// for Excel.
export const OFFICE_VIEWER_LIMIT: Record<string, number> = {
  "application/msword": 10 * 2 ** 20,
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": 10 * 2 ** 20,
  "application/vnd.ms-powerpoint": 10 * 2 ** 20,
  "application/vnd.ms-powerpoint.presentation.macroenabled.12": 10 * 2 ** 20,
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": 10 * 2 ** 20,
  "application/vnd.openxmlformats-officedocument.presentationml.slideshow": 10 * 2 ** 20,
  "application/vnd.ms-excel": 5 * 2 ** 20,
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": 5 * 2 ** 20,
};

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
  if (mimeType in OFFICE_VIEWER_LIMIT) return "office";
  if (ARCHIVES.has(mimeType)) return "archive";
  return "other";
}
