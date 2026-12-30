// main.js: the address Express listens on. On iOS loopback only: the WebView, the player and the bridge all use
// 127.0.0.1, and on 0.0.0.0 the Wi-Fi could reach the /api/cast/* routes, which skip the loopback guard.
// Android keeps 0.0.0.0, as before.
function listenHost() {
  return process.platform === "ios" ? "127.0.0.1" : "0.0.0.0";
}

module.exports = { listenHost };
