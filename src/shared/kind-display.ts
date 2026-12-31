// @unocss-include: UnoCSS skips plain .ts files, and the icon classes below exist nowhere else.
import type { FileKind } from "#src/shared/file-kind";

export interface KindDisplay {
  /** UnoCSS icon class. */
  icon: string;
  /** Spanish label shown next to a file's size and date; empty for files with no useful kind. */
  label: string;
}

export const KIND_DISPLAY: Record<FileKind, KindDisplay> = {
  folder: { icon: "i-lucide:folder", label: "Carpeta" },
  video: { icon: "i-lucide:video", label: "Video" },
  audio: { icon: "i-lucide:music", label: "Audio" },
  image: { icon: "i-lucide:image", label: "Imagen" },
  pdf: { icon: "i-lucide:file-text", label: "PDF" },
  code: { icon: "i-lucide:code", label: "Código" },
  markdown: { icon: "i-lucide:file-text", label: "Markdown" },
  document: { icon: "i-lucide:file-spreadsheet", label: "Documento" },
  office: { icon: "i-lucide:file-text", label: "Documento de Office" },
  archive: { icon: "i-lucide:archive", label: "Archivo comprimido" },
  other: { icon: "i-lucide:file", label: "" },
};
