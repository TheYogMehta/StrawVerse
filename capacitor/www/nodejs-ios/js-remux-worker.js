"use strict";
// iOS only. Runs jsRemux (js-remux.js) in a worker thread, so a long remux doesn't hold up the
// backend's event loop (/health, the UI). This file is both the worker's entry and, on the main
// thread, the hook main.js installs as global.__strawverseJsRemux.
let wt = null;
try {
  wt = require("node:worker_threads");
} catch (_) {}

// Loaded only when needed: if Mediabunny can't load, the backend still boots and downloads keep the .ts.
const remuxer = () => require("./js-remux.js");

if (wt && !wt.isMainThread && wt.workerData?.jsRemux) {
  const { jsRemux } = remuxer();
  const port = wt.parentPort;
  const controller = new AbortController();
  port.on("message", (m) => m === "abort" && controller.abort());
  port.postMessage({ type: "ready" });
  jsRemux({
    ...wt.workerData.jsRemux,
    signal: controller.signal,
    onProgress: (p) => port.postMessage({ type: "progress", p }),
  }).then(
    (result) => port.postMessage({ type: "done", result }),
    (err) => port.postMessage({ type: "error", message: String(err?.message || err), code: err?.code }),
  );
}

function createJsRemuxHook(workerPath, log = console.log) {
  let logged = false;
  const logOnce = (line) => {
    if (logged) return;
    logged = true;
    log(line);
  };
  const inline = async (opts, reason) => {
    logOnce(`[ios] js-remux runs inline (worker unavailable: ${reason})`);
    return { ...(await remuxer().jsRemux(opts)), mode: "inline" };
  };

  function remux(opts) {
    const { signal = null, onProgress = null, ...data } = opts;
    let worker;
    try {
      worker = new wt.Worker(workerPath, { workerData: { jsRemux: data } });
    } catch (err) {
      return inline(opts, err?.code || "error");
    }
    return new Promise((resolve, reject) => {
      let ready = false;
      let settled = false;
      const abort = () => worker.postMessage("abort");
      const settle = () => {
        settled = true;
        signal?.removeEventListener("abort", abort);
        worker.terminate();
      };
      signal?.addEventListener("abort", abort);
      if (signal?.aborted) abort();

      worker.on("message", (m) => {
        if (settled) return;
        if (m.type === "ready") {
          ready = true;
          logOnce("[ios] js-remux worker ready");
        } else if (m.type === "progress") {
          try {
            onProgress?.(m.p);
          } catch (_) {}
        } else if (m.type === "done") {
          settle();
          resolve({ ...m.result, mode: "worker" });
        } else if (m.type === "error") {
          settle();
          reject(Object.assign(new Error(m.message), m.code ? { code: m.code } : {}));
        }
      });
      // Not the error's own message: it can hold a path.
      worker.on("error", (err) => {
        if (settled) return;
        settle();
        if (ready) reject(Object.assign(new Error("JS remux worker failed"), { code: err?.code }));
        else inline(opts, err?.code || "error").then(resolve, reject);
      });
      worker.on("exit", () => {
        if (settled) return;
        settle();
        reject(new Error("JS remux worker exited"));
      });
    });
  }

  return { remux, probeDuration: (file) => remuxer().probeDuration(file) };
}

// Remuxes `input` to `${input}.selftest.mp4` and logs the result with the largest event-loop lag
// seen meanwhile. main.js runs it only when STRAWVERSE_JS_REMUX_SELFTEST is set (the iOS CI job).
async function selfTest(hook, input, log = console.log) {
  const tick = 20;
  let maxLagMs = 0;
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    maxLagMs = Math.max(maxLagMs, now - last - tick);
    last = now;
  }, tick);
  const t0 = Date.now();
  try {
    const r = await hook.remux({ videoInput: input, outputPath: `${input}.selftest.mp4` });
    const ms = Date.now() - t0;
    log(
      `[ios] js-remux self-test ok (${r.mode}): ${r.videoPackets} video + ${r.audioPackets} audio packets, ` +
        `${r.durationSec.toFixed(1)} s, ${ms} ms, max event-loop lag ${maxLagMs} ms`,
    );
    return { ok: true, ...r, ms, maxLagMs };
  } catch (err) {
    log(`[ios] js-remux self-test failed: ${err?.code || err?.message}`);
    return { ok: false, maxLagMs };
  } finally {
    clearInterval(timer);
  }
}

module.exports = { createJsRemuxHook, selfTest };
