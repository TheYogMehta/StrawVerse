// Loaded by `npm test` (node --require): the backend's packages are installed in
// electron/node_modules, so point Node there when tests run from the repo root.
const path = require("path");
const Module = require("module");

process.env.NODE_PATH = [
  path.join(__dirname, "..", "..", "electron", "node_modules"),
  process.env.NODE_PATH,
]
  .filter(Boolean)
  .join(path.delimiter);
Module._initPaths();
