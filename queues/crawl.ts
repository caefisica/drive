import { defineQueue } from "void";
import { queues } from "void/queues";
import { crawlStep, startCrawl, type CrawlMessage } from "#src/services/drive-sync";

export const maxBatchSize = 1;
export const maxBatchTimeout = 30;
export const maxRetries = 3;

// A crawl is a chain of messages for one drive: a start, then one step at a time until no folder is
// pending. A message of any other shape is from an older release and is dropped.
export default defineQueue<CrawlMessage>(async (batch, env) => {
  for (const msg of batch.messages) {
    const body = msg.body;
    const next =
      body.type === "start"
        ? await startCrawl(body.driveIdx, env)
        : body.type === "step"
          ? await crawlStep(body, env)
          : null;

    if (next) {
      await queues.crawl.send(next);
    }

    msg.ack();
  }
});
