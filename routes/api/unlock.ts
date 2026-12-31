import { defineHandler } from "void";
import { isDriveIdx } from "#src/server/platform/config";
import { signUnlockCookie, type UnlockEntry } from "#src/server/access/crypto";
import { checkPassword, getUnlockedFolders } from "#src/server/access/folder-access";

export const POST = defineHandler(async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    driveIdx?: unknown;
    folderId?: unknown;
    password?: unknown;
  } | null;

  if (
    !isDriveIdx(body?.driveIdx) ||
    typeof body.folderId !== "string" ||
    !body.folderId ||
    typeof body.password !== "string" ||
    !body.password
  ) {
    return c.json({ error: "invalid request" }, 400);
  }

  const { driveIdx, folderId, password } = body;

  const visitor = c.req.header("cf-connecting-ip") ?? "unknown";
  const { success } = await c.env.UNLOCK_LIMITER.limit({
    key: `${visitor}:${driveIdx}:${folderId}`,
  });
  if (!success) return c.json({ error: "too many attempts, try again in a minute" }, 429);

  const check = await checkPassword(driveIdx, folderId, password, c.env);
  if (check === "no-password") {
    return c.json({ error: "no password set for this folder" }, 404);
  }
  if (check === "incorrect") {
    return c.json({ error: "incorrect password" }, 401);
  }

  const existing = await getUnlockedFolders(c.req.header("cookie"), c.env.UNLOCK_SECRET);

  const already = existing.some((u) => u.d === driveIdx && u.f === folderId);
  const entries: UnlockEntry[] = already ? existing : [...existing, { d: driveIdx, f: folderId }];

  const cookieValue = await signUnlockCookie(entries, c.env.UNLOCK_SECRET);

  c.header(
    "Set-Cookie",
    `drive_unlock=${encodeURIComponent(cookieValue)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`,
  );

  return c.json({ ok: true });
});
