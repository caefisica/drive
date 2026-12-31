const UNITS = ["B", "KB", "MB", "GB", "TB"];

export function formatSize(bytes?: number): string {
  if (!bytes) return "";
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${UNITS[unit]}`;
}

// One fixed zone, so the server and the browser print the same day and hydration matches.
const DATE = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  year: "numeric",
  month: "short",
  day: "numeric",
});

export function formatDate(iso?: string): string {
  return iso ? DATE.format(new Date(iso)) : "";
}
