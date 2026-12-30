// Fetches the home page and every built file it links. Exits 1 when any answers other than 200, or a
// built file comes without immutable caching.
// With a URL it checks that app once it serves the local build. Without one it builds nothing: it
// serves the current build with `vp preview`, with placeholder secrets, and checks that.

import { readdirSync } from "node:fs";

const PREVIEW_PORT = 8790;
const PREVIEW_BASE = `http://localhost:${PREVIEW_PORT}/`;
// The directory `void deploy` uploads as the Worker's static assets.
const DEPLOYED_ASSETS = ".cloudflare/output/v1/workers/default/assets/assets";
const ROLLOUT_LIMIT_MS = 90_000;

async function linkedFiles(base: string): Promise<{ status: number; files: string[] }> {
  const home = await fetch(base);
  const files = [...new Set((await home.text()).match(/\/assets\/[^"'\s)]+/g) ?? [])];
  return { status: home.status, files };
}

type Observation = { status: number; files: string[] };
type CheckResult = { failures: string[]; fileCount: number };

async function inspect(base: string, { status, files }: Observation): Promise<string[]> {
  const failures = status === 200 ? [] : [`/ answered ${status}`];
  if (files.length === 0) failures.push("/ links no file under /assets/");

  for (const file of files) {
    const response = await fetch(new URL(file, base));
    await response.body?.cancel();
    if (response.status !== 200) failures.push(`${file} answered ${response.status}`);
    else if (!response.headers.get("cache-control")?.includes("immutable")) {
      failures.push(`${file} is not cached as immutable`);
    }
  }

  return failures;
}

// Cloudflare rolls a new version out over seconds. Until it finishes, an old isolate can serve a
// home page that links the previous build's files, and a new file can answer 404 for a while
// after the new home page links it. The pass checks the files one observed home page links: a
// second one can hit the old version again and fail a deployment that already works.
async function waitForRollout(base: string): Promise<CheckResult> {
  const built = new Set(readdirSync(DEPLOYED_ASSETS).map((name) => `/assets/${name}`));
  const deadline = Date.now() + ROLLOUT_LIMIT_MS;
  let lastFailures: string[] = [];
  while (Date.now() < deadline) {
    const observed = await linkedFiles(base);
    if (observed.files.length > 0 && observed.files.every((file) => built.has(file))) {
      const failures = await inspect(base, observed);
      if (failures.length === 0) return { failures, fileCount: observed.files.length };
      lastFailures = failures;
    }
    await Bun.sleep(3000);
  }
  const detail = lastFailures.length > 0 ? `: ${lastFailures.join("; ")}` : "";
  throw new Error(`${base} did not serve this build's files within 90s${detail}`);
}

async function check(base: string): Promise<CheckResult> {
  const observed = await linkedFiles(base);
  return { failures: await inspect(base, observed), fileCount: observed.files.length };
}

async function waitForServer(base: string, server: Bun.Subprocess) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null) throw new Error(`vp preview exited with ${server.exitCode}`);
    try {
      await fetch(base);
      return;
    } catch {
      await Bun.sleep(500);
    }
  }
  throw new Error(`vp preview did not answer at ${base}`);
}

async function checkPreview(): Promise<CheckResult> {
  const base = PREVIEW_BASE;
  // vp runs vite, and vite runs workerd, as child processes. The server leads its own process group
  // so one signal stops all three.
  const server = Bun.spawn(
    ["bunx", "vp", "preview", "--port", String(PREVIEW_PORT), "--strictPort"],
    {
      detached: true,
      env: {
        ...process.env,
        // The Cloudflare Vite plugin passes these to the Worker as secrets. env.ts requires them to boot.
        CLOUDFLARE_INCLUDE_PROCESS_ENV: "true",
        DRIVES: "[]",
        STREAM_SECRET: "preview",
        UNLOCK_SECRET: "preview",
      },
      stdout: "ignore",
      stderr: "inherit",
    },
  );

  try {
    await waitForServer(base, server);
    return await check(base);
  } finally {
    process.kill(-server.pid, "SIGTERM");
    await server.exited;
  }
}

const url = process.argv[2];
const base = url ?? PREVIEW_BASE;
const result = url ? await waitForRollout(url) : await checkPreview();
console.log(`${base}: / and ${result.fileCount} files checked`);
for (const failure of result.failures) console.error(failure);
process.exit(result.failures.length === 0 ? 0 : 1);
