import { defineQueue } from "void";
import { queues } from "void/queues";
import { getDrive } from "#src/config";
import { resolveFolderId } from "#src/integrations/google-drive";
import { crawlFolder, initializeSyncState } from "#src/services/drive-sync";

type CrawlMessage =
  | { type: "init"; driveIdx: number }
  | { type: "folder"; driveIdx: number; folderId: string };

export const maxBatchSize = 1;
export const maxBatchTimeout = 30;
export const maxRetries = 3;

// A queue takes at most 100 messages in one send.
const SEND_LIMIT = 100;

async function enqueueFolders(driveIdx: number, folderIds: string[]) {
  for (let start = 0; start < folderIds.length; start += SEND_LIMIT) {
    await queues.crawl.sendBatch(
      folderIds
        .slice(start, start + SEND_LIMIT)
        .map((folderId) => ({ body: { type: "folder" as const, driveIdx, folderId } })),
    );
  }
}

export default defineQueue<CrawlMessage>(async (batch, env) => {
  for (const msg of batch.messages) {
    const { type } = msg.body;

    if (type === "init") {
      const { driveIdx } = msg.body;
      const drive = getDrive(driveIdx, env);
      if (!drive) {
        msg.ack();
        continue;
      }

      const rootId = await resolveFolderId(driveIdx, drive.rootId, env);

      await initializeSyncState(driveIdx, rootId, env);

      await enqueueFolders(driveIdx, [rootId]);

      msg.ack();
    } else if (type === "folder") {
      const { driveIdx, folderId } = msg.body;

      const { folderIds } = await crawlFolder(driveIdx, folderId, env);

      await enqueueFolders(driveIdx, folderIds);

      msg.ack();
    }
  }
});
