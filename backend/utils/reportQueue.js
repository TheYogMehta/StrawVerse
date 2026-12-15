const axios = require("axios");
const { logger } = require("./AppLogger");

const MIN_INTERVAL_MS = 600;
const queue = [];
let processing = false;
let lastSentAt = 0;

async function drainQueue() {
  if (processing) return;
  processing = true;
  try {
    while (queue.length > 0) {
      const job = queue.shift();
      const waitMs = Math.max(0, MIN_INTERVAL_MS - (Date.now() - lastSentAt));
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }
      lastSentAt = Date.now();
      try {
        const res = await job.run();
        job.resolve(res);
      } catch (err) {
        const status = err?.response?.status;
        if ((status === 429 || status >= 500) && job.retries < 2) {
          const retryAfterHeader = Number(
            err?.response?.headers?.["retry-after"],
          );
          const backoffMs =
            !isNaN(retryAfterHeader) && retryAfterHeader > 0
              ? retryAfterHeader * 1000
              : 1500 * (job.retries + 1);
          await new Promise((r) => setTimeout(r, backoffMs));
          job.retries += 1;
          queue.unshift(job);
        } else {
          job.reject(err);
        }
      }
    }
  } finally {
    processing = false;
  }
}

/**
 * Enqueue an outbound HTTP report so bursts of link/unlink/unmapped reports
 * don't overwhelm the mapping server or trigger Discord rate limits.
 */
function enqueueReport(runFn) {
  return new Promise((resolve, reject) => {
    queue.push({ run: runFn, retries: 0, resolve, reject });
    drainQueue();
  });
}

function enqueueReportPost(url, data, config = {}) {
  const client = global.axios || axios;
  return enqueueReport(() =>
    client.post(url, data, { timeout: 8000, ...config }),
  );
}

function enqueueReportDelete(url, config = {}) {
  const client = global.axios || axios;
  return enqueueReport(() => client.delete(url, { timeout: 8000, ...config }));
}

module.exports = {
  enqueueReport,
  enqueueReportPost,
  enqueueReportDelete,
  logger,
};
