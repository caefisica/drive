import { defineHandler } from "void";
import { parseDriveIdx } from "#src/server/platform/config";
import { secretsEqual } from "#src/server/access/crypto";
import { syncDrive } from "#src/server/sync/drive-sync";

export const POST = defineHandler(async (c) => {
  const channelToken = c.req.header("x-goog-channel-token") ?? "";
  if (!c.env.WEBHOOK_SECRET || !(await secretsEqual(channelToken, c.env.WEBHOOK_SECRET))) {
    return c.body(null, 403);
  }

  const driveIdx = parseDriveIdx(c.req.param("driveIdx"));
  if (driveIdx === null) return c.body(null, 400);

  c.executionCtx.waitUntil(syncDrive(driveIdx, c.env));

  return c.body(null, 200);
});
