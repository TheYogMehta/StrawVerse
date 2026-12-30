// iOS only (main.js): keeps Express listening on its port. iOS may reclaim the sockets of a
// suspended app (Apple TN2277), and Node can't restart in-process, so the server listens again:
// - when it closes or errors after it was listening (a failed accept on a reclaimed socket);
// - when the port refuses a loopback connection, checked every few seconds (on CI a reclaimed
//   listener raised no event at all).
// An error before the first 'listening' is left alone: that is a boot error.
const net = require("net");

function keepListening(
  server,
  listen,
  { port, retryMs = 1000, tickMs = 3000, probeTimeoutMs = 2000, log = console.log } = {},
) {
  let current = server;
  let timer = null;

  function relisten(why) {
    if (timer) return;
    log(`[ios] Express listener ${why}, listening again in ${retryMs} ms`);
    // Closed at once: a reclaimed listener can emit accept errors in a loop until it is closed.
    current.close();
    timer = setTimeout(() => {
      timer = null;
      current = watch(listen());
      current.once("listening", () => log(`[ios] Express listening again on port ${port}`));
    }, retryMs);
  }

  function watch(s) {
    s.on("error", (e) => s === current && relisten(`error ${e.code || e.message}`));
    s.on("close", () => s === current && relisten("closed"));
    return s;
  }

  if (server.listening) watch(server);
  else server.once("listening", () => watch(server));

  function check() {
    const s = current;
    if (timer || !s.listening) return;
    const probe = net.connect({ port, host: "127.0.0.1" });
    // Only a refusal counts: a slow answer is a busy event loop, and EMFILE, ENFILE or
    // EADDRNOTAVAIL say nothing about the listener.
    probe.setTimeout(probeTimeoutMs, () => probe.destroy());
    probe.on("connect", () => probe.destroy());
    probe.on("error", (e) => e.code === "ECONNREFUSED" && s === current && relisten("not answering (ECONNREFUSED)"));
  }

  setInterval(check, tickMs).unref();

  return { check };
}

module.exports = { keepListening };
