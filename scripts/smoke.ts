// Fetches the home page and every built file it links. Exits 1 when any answers other than 200, or a
// built file comes without immutable caching.
// With a URL it checks that app. Without one it builds nothing: it serves the current build with
// `vp preview`, with placeholder secrets, and checks that.

const PREVIEW_PORT = 8790;

async function check(base: string): Promise<string[]> {
  const home = await fetch(base);
  const failures = home.status === 200 ? [] : [`/ answered ${home.status}`];
  const files = [...new Set((await home.text()).match(/\/assets\/[^"'\s)]+/g) ?? [])];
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
        // Wrangler passes these to the Worker as secrets. env.ts requires them to boot.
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
const failures = url ? await check(url) : await checkPreview();
for (const failure of failures) console.error(failure);
process.exit(failures.length === 0 ? 0 : 1);
