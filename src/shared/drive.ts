export const FOLDER_MIME = "application/vnd.google-apps.folder";

// The file that holds a folder's password. Listings, lookups, the index and search all skip it.
export const PASSWORD_FILE = ".password";

export type DriveSummary = {
  id: number;
  name: string;
  kind?: "my_drive" | "shared_drive" | "folder";
};
