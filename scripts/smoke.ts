// Fetches the home page and every built file it links. Exits 1 when any answers other than 200, or a
// built file comes without immutable caching.
// With a URL it checks that app once it serves the local build. Without one it builds nothing: it
// serves the current build with `vp preview`, with placeholder secrets, and checks that.

import { readdirSync } from "node:fs";

const PREVIEW_PORT = 8790;
// The directory `void deploy` uploads as the Worker's static assets.
const DEPLOYED_ASSETS = ".cloudflare/output/v1/workers/default/assets/assets";
const ROLLOUT_LIMIT_MS = 90_000;

async function linkedFiles(base: string): Promise<{ status: number; files: string[] }> {
  const home = await fetch(base);
  const files = [...new Set((await home.text()).match(/\/assets\/[^"'\s)]+/g) ?? [])];
  return { status: home.status, files };
}

async function answersOk(base: string, file: string): Promise<boolean> {
  const response = await fetch(new URL(file, base));
  await response.body?.cancel();
  return response.status === 200;
}

// Cloudflare rolls a new version out over seconds. Until it finishes, an old isolate can serve a
// home page that links the previous build's files, and a new file can answer 404 for a while
// after the new home page links it.
async function waitForRollout(base: string) {
  const built = new Set(readdirSync(DEPLOYED_ASSETS).map((name) => `/assets/${name}`));
  const deadline = Date.now() + ROLLOUT_LIMIT_MS;
  while (Date.now() < deadline) {
    const { files } = await linkedFiles(base);
    if (files.length > 0 && files.every((file) => built.has(file))) {
      const served = await Promise.all(files.map((file) => answersOk(base, file)));
      if (served.every(Boolean)) return;
    }
    await Bun.sleep(3000);
  }
  throw new Error(`${base} did not serve this build's files within 90s`);
}

async function check(base: string): Promise<string[]> {
  const { status, files } = await linkedFiles(base);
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

  console.log(`${base}: / and ${files.length} files checked`);
  return failures;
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

async function checkPreview(): Promise<string[]> {
  const base = `http://localhost:${PREVIEW_PORT}/`;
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
if (url) await waitForRollout(url);
const failures = url ? await check(url) : await checkPreview();
for (const failure of failures) console.error(failure);
process.exit(failures.length === 0 ? 0 : 1);
