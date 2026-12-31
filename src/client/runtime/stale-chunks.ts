// For a few seconds after a deploy, a visit can be answered by the new version while this tab
// still runs the old build, whose hashed page files the new version no longer serves. Vite fires
// `vite:preloadError` when such an import fails. Loading the destination as a new document picks
// up the current build.

type Navigation = { state: string; location?: URL };

const RELOAD_KEY = "drive:stale-chunk-reload";
const RELOAD_WINDOW_MS = 30_000;

// A reload that lands on the same missing file must not reload again, or the tab loops.
function claimReload(target: string): boolean {
  try {
    const previous = JSON.parse(sessionStorage.getItem(RELOAD_KEY) ?? "null") as {
      target: string;
      at: number;
    } | null;
    if (previous?.target === target && Date.now() - previous.at < RELOAD_WINDOW_MS) return false;
    sessionStorage.setItem(RELOAD_KEY, JSON.stringify({ target, at: Date.now() }));
  } catch {
    return false;
  }
  return true;
}

// A failed hover prefetch leaves the navigation idle; Void retries that import on the click.
export function reloadOnStaleChunk(navigation: Navigation): () => void {
  const onPreloadError = (event: Event) => {
    if (navigation.state === "idle" || !navigation.location) return;
    const target = navigation.location.href;
    if (!claimReload(target)) return;
    event.preventDefault();
    location.assign(target);
  };
  window.addEventListener("vite:preloadError", onPreloadError);
  return () => window.removeEventListener("vite:preloadError", onPreloadError);
}
