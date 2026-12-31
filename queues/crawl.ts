import { defineQueue } from "void";
import { queues } from "void/queues";
import { layoutsStep } from "#src/server/media/media-layouts";
import { crawlStep, startCrawl, type CrawlMessage } from "#src/server/sync/sync-crawl";
import { subtreeStep } from "#src/server/sync/sync-subtree";

export const maxBatchSize = 1;
export const maxBatchTimeout = 30;
export const maxRetries = 3;

// A crawl is a chain of messages for one drive: a start, then one step at a time until no folder is
// pending. A subtree step fans out into one step per 20 subfolders it found, which a queue send of
// at most 100 messages carries. A message of any other shape is from an older release and is
// dropped.
export default defineQueue<CrawlMessage>(async (batch, env) => {
  for (const msg of batch.messages) {
    const body = msg.body;

    if (body.type === "subtree") {
      const steps = await subtreeStep(body, env);

      for (let start = 0; start < steps.length; start += 100) {
        await queues.crawl.sendBatch(
          steps.slice(start, start + 100).map((step) => ({ body: step })),
        );
      }
    } else {
      const next =
        body.type === "start"
          ? await startCrawl(body.driveIdx, env)
          : body.type === "step"
            ? await crawlStep(body, env)
            : body.type === "layouts"
              ? await layoutsStep(body, env)
              : null;

      if (next) {
        await queues.crawl.send(next);
      }
    }

    msg.ack();
  }
});
