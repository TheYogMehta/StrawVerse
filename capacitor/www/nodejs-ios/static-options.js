// iOS only (main.js): the options express.static serves the GUI with. iOS gives every app-bundle file one fixed
// mtime, so express's size+mtime ETag can match the old index.html after an update: the WebView gets 304, keeps it,
// and its old hashed assets are gone (a white screen). No validators and no caching instead; on loopback that's free.
module.exports = {
  etag: false,
  lastModified: false,
  cacheControl: false,
  setHeaders: (res) => res.setHeader("Cache-Control", "no-store"),
};
