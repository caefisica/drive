import type { DriveSummary } from "#src/shared/drive";
import type { FileKind } from "#src/shared/file-kind";

export type ListedFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: number;
  modifiedTime?: string;
  urlName: string;
};

export type PageFrame = {
  drives: DriveSummary[];
  drive: DriveSummary;
  driveIdx: number;
  path: string;
  contributeUrl: string | null;
};

export type LockedPage = PageFrame & {
  type: "locked";
  folderId: string;
  segments: string[];
};

export type DirectoryPage = PageFrame & {
  type: "directory";
  segments: string[];
  items: Array<ListedFile & { kind: FileKind }>;
  shareId: string | null;
};

export type PageNeighbour = { name: string; href: string };

export type FilePage = PageFrame & {
  type: "file";
  segments: string[];
  shareId: string;
  file: Omit<ListedFile, "urlName"> & { kind: FileKind };
  neighbours: {
    position: number;
    total: number;
    previous: PageNeighbour | null;
    next: PageNeighbour | null;
  };
  streamUrl: string;
  exportUrl: string | null;
  exportExt: string;
  previewUrl: string | null;
  officeUrl: string | null;
  renderedHtml: string | null;
};

// What a browse page renders. Not-found and not-crawled never reach a component: the loader turns
// them into Void's error pages.
export type ShownPage = LockedPage | DirectoryPage | FilePage;
export type PageResult = ShownPage | { type: "not-found" } | { type: "not-crawled" };

export type EmbedPage = {
  file: { id: string; name: string; kind: "video" | "audio" };
  streamUrl: string;
  pageUrl: string;
};
