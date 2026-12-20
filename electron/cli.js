// StrawVerse command line: search, inspect and download anime without opening the app window.
// Runs on Electron, not plain Node: sources behind Cloudflare need its browser to pass the check.
//   dev:       npm run cli -- <command>      (from the repository root; no command = menus)
//   installed: strawverse-cli <command> (Windows), strawverse --cli -- <command> (Linux, macOS)
const { app } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const Module = require("node:module");
const crypto = require("node:crypto");
const { createMenus, QUIT } = require("./cli-menu");
const readline = require("node:readline");
const { parseArgs } = require("node:util");
const { PassThrough } = require("node:stream");

const USAGE = `StrawVerse command line

Usage: strawverse <command> [options]
       strawverse                (no command, in a terminal: menus to search and download)

Commands:
  search <title>          Search anime (the same search as the app)
  info <id>               Show a title and its episodes
  download <id>           Download a title (all episodes, or --episodes)
  download-all [title]    Download every title of the active source,
                          or every title of it that matches <title>
  queue                   Show the download queue
  queue run               Download what is already in the queue
  queue resume            Resume a paused queue and download it

Options:
  --episodes <list>       Episodes to download, e.g. 1-12,15 (default: all)
  --dub                   Download dub instead of sub
  --quality <q>           1080p, 720p, 480p or 360p (default: your setting)
  --page <n>              Search result page (default: 1)
  --dry-run               Show what would be downloaded, download nothing
  --yes                   Do not ask before download-all
  --verbose               Show the backend log
  --help                  Show this help

<id> is the id search shows: a MyAnimeList id (59978), or provider:id
(pahe:3630) for titles without a MyAnimeList entry.

Settings, library, queue and download folder are shared with the app.
The app and the command line cannot run at the same time.`;

const QUALITY_MB = { "1080p": 350, "720p": 180, "480p": 100, "360p": 60 };

// "1-3,5,7-8" -> Set {1,2,3,5,7,8}; null for "all" or nothing.
function parseEpisodeList(text) {
  if (text === undefined || text === null) return null;
  const trimmed = String(text).trim();
  if (trimmed === "" || trimmed.toLowerCase() === "all") return null;
  const set = new Set();
  for (const part of trimmed.split(",")) {
    const m = part.trim().match(/^(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?$/);
    if (!m) throw new Error(`Bad episode list "${text}" (example: 1-12,15)`);
    const from = Number(m[1]);
    if (m[2] === undefined) {
      set.add(from);
      continue;
    }
    const to = Number(m[2]);
    if (to < from) throw new Error(`Bad episode range "${part.trim()}"`);
    for (let n = Math.ceil(from); n <= to; n++) set.add(n);
  }
  return set;
}

// [1,2,3,5,7,8] -> "1-3, 5, 7-8" (whole numbers form ranges, others stay single)
function formatRanges(numbers) {
  const sorted = [...new Set(numbers.map(Number))]
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  const parts = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    let end = start;
    while (
      Number.isInteger(end) &&
      i + 1 < sorted.length &&
      sorted[i + 1] === end + 1
    ) {
      end = sorted[++i];
    }
    parts.push(end === start ? String(start) : `${start}-${end}`);
  }
  return parts.join(", ");
}

// "59978" -> MAL id; "pahe:3630" -> provider id. Same routes the app's cards use.
function parseTitleId(text) {
  const value = String(text || "").trim();
  const m = value.match(/^([^:\s]+):(.+)$/);
  if (m) return { source: m[1], id: m[2] };
  if (/^\d+$/.test(value)) return { source: "mal", id: value };
  throw new Error(
    `"${value}" is not an id. Use the id search shows: a MyAnimeList id like 59978, or provider:id like pahe:3630.`,
  );
}

// The backend's DownloadedEpisodes: numbers, or "s1_e5" from season-folder layouts.
// Read like the app's episode list: anime episodes are season 1.
function downloadedEpisodeNumbers(list) {
  const numbers = new Set();
  for (const entry of Array.isArray(list) ? list : []) {
    const tagged = /^s(\d+)_e([\d.]+)$/i.exec(String(entry));
    if (tagged) {
      if (Number(tagged[1]) === 1) numbers.add(Number(tagged[2]));
    } else if (!isNaN(parseFloat(entry))) {
      numbers.add(parseFloat(entry));
    }
  }
  return numbers;
}

// Same estimate as the app's Download All dialog.
// Rough on purpose: fixed MB per 24-min episode, 12 episodes for unknown counts; real sizes vary by source.
function estimateSize(episodeCounts, quality) {
  const mbPerEpisode = QUALITY_MB[quality] || QUALITY_MB["1080p"];
  let episodes = 0;
  let unknown = 0;
  for (const c of episodeCounts) {
    const count = parseInt(c, 10);
    if (!(count > 0)) unknown++;
    episodes += count > 0 ? count : 12;
  }
  const mb = episodes * mbPerEpisode;
  const gb = mb / 1024;
  const text =
    gb >= 1024
      ? `${(gb / 1024).toFixed(1)} TB`
      : gb >= 1
        ? `${Math.ceil(gb)} GB`
        : `${mb} MB`;
  return { text, episodes, unknown, mbPerEpisode };
}

function parseCli(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      episodes: { type: "string" },
      dub: { type: "boolean", default: false },
      quality: { type: "string" },
      page: { type: "string", default: "1" },
      "dry-run": { type: "boolean", default: false },
      yes: { type: "boolean", default: false },
      verbose: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.quality && !QUALITY_MB[values.quality]) {
    throw new Error(
      `Unknown quality "${values.quality}" (use 1080p, 720p, 480p or 360p)`,
    );
  }
  const page = Number(values.page);
  if (!Number.isInteger(page) || page < 1) {
    throw new Error(`Bad page "${values.page}"`);
  }
  return {
    command: positionals[0],
    args: positionals.slice(1),
    opts: {
      ...values,
      page,
      dryRun: values["dry-run"],
      episodeSet: parseEpisodeList(values.episodes),
    },
  };
}

module.exports = {
  parseEpisodeList,
  formatRanges,
  parseTitleId,
  downloadedEpisodeNumbers,
  estimateSize,
  parseCli,
};

// Relay: plain Node starts the Electron part and passes the terminal through.
// On Windows the Electron exe is a GUI program and gets no terminal of its own
// (no key input at all), so menus, prompts and the progress line need this.
function runRelay() {
  const { spawn } = require("node:child_process");
  const net = require("node:net");
  const os = require("node:os");
  const tty = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const size = () =>
    `${process.stdout.columns || 80};${process.stdout.rows || 24}`;
  const userArgs = process.argv.slice(2);
  if (userArgs[0] === "--") userArgs.shift();
  const start = (keysPath) => {
    const child = spawn(
      require("electron"), // in plain Node: the path of the Electron binary
      [__filename, "--", ...userArgs],
      {
        cwd: __dirname,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          ...(keysPath
            ? { STRAWVERSE_CLI_KEYS: keysPath, STRAWVERSE_CLI_SIZE: size() }
            : {}),
        },
      },
    );
    child.stdout.pipe(process.stdout);
    child.stderr.pipe(process.stderr);
    // Without a terminal Ctrl+C arrives as a signal here; with one it reaches the child as a key.
    // Rough on purpose: a killed child leaves a running ffmpeg behind; only happens without a terminal.
    process.on("SIGINT", () => child.kill());
    child.on("close", (code, signal) => {
      if (tty) process.stdin.setRawMode(false);
      process.exit(code ?? (signal ? 1 : 0));
    });
  };
  if (!tty) return start(null);

  // Keys go over a local socket, not the child's stdin: on Windows Electron cannot
  // exit while a read on its stdin pipe is pending.
  const id = `strawverse-cli-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  const keysPath =
    process.platform === "win32"
      ? `\\\\.\\pipe\\${id}`
      : path.join(os.tmpdir(), `${id}.sock`);
  let sock = null;
  const pending = [];
  const send = (d) => (sock ? sock.write(d) : pending.push(d));
  const server = net.createServer((s) => {
    server.close(); // one connection: the child's
    sock = s;
    sock.on("error", () => {}); // keys typed while the child exits
    pending.splice(0).forEach((d) => sock.write(d));
  });
  server.listen(keysPath, () => {
    process.stdin.setRawMode(true);
    process.stdin.on("data", send);
    process.stdout.on("resize", () => send(`\x1b]sv;${size()}\x07`));
    start(keysPath);
  });
}

// Plain Node: the unit tests get the helpers above, "node cli.js" runs the relay.
if (!process.versions.electron) {
  if (require.main === module) runRelay();
  return;
}

// ----------------------------------------------------------------------------

// Installed: "strawverse --cli -- <command>" (via gui.js). Dev: "electron cli.js -- <command>".
const cliIndex = process.argv.indexOf("--cli");
let argv =
  cliIndex >= 0 ? process.argv.slice(cliIndex + 1) : process.argv.slice(2);
// The launchers pass "--" first: without it Electron exits on any argument after a
// URL-like one (its guard against protocol-link injection), e.g. pahe:3630 or "re:zero".
if (argv[0] === "--") argv = argv.slice(1);

function out(line = "") {
  process.stdout.write(line + "\n");
}

// The queue table stores episode numbers as 3.0; show 3.
const epNum = (n) =>
  Number.isFinite(Number(n)) ? String(Number(n)) : String(n);

const plural = (n, word) =>
  `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

// Keys and screen size come from our own terminal (Linux, macOS) or from the relay.
const relayed = Boolean(process.env.STRAWVERSE_CLI_KEYS);
const canAsk = relayed || Boolean(process.stdin.isTTY);
const term = {
  isTTY: relayed || Boolean(process.stdout.isTTY),
  columns: Number(String(process.env.STRAWVERSE_CLI_SIZE).split(";")[0]) || 80,
  rows: Number(String(process.env.STRAWVERSE_CLI_SIZE).split(";")[1]) || 24,
  keys: new PassThrough(),
};
const termSize = () =>
  !relayed && process.stdout.isTTY
    ? { columns: process.stdout.columns, rows: process.stdout.rows }
    : { columns: term.columns, rows: term.rows };

let parsed;
try {
  parsed = parseCli(argv);
} catch (err) {
  process.stderr.write(`Error: ${err.message}\nRun with --help for usage.\n`);
  app.exit(2);
  return;
}
const { command, args, opts } = parsed;
if (opts.help || (!command && !canAsk)) {
  out(USAGE);
  app.exit(opts.help ? 0 : 2);
  return;
}

process.noDeprecation = true;
app.commandLine.appendSwitch("log-level", "3"); // keep Chromium's own errors out of the terminal
if (app.dock) app.dock.hide();

// Same data folder as the app (Electron's "userData" for the name "strawverse").
const dataDir =
  process.env.STRAWVERSE_DATA_DIR ||
  path.join(app.getPath("appData"), "strawverse");
process.env.STRAWVERSE_DATA_DIR = dataDir;
app.setPath("userData", dataDir);

// One StrawVerse at a time: both would download the same queue into the same folders.
if (!app.requestSingleInstanceLock()) {
  process.stderr.write(
    "Error: StrawVerse is already running (the app or another command line). Close it first.\n",
  );
  app.exit(1);
  return;
}

if (canAsk) {
  if (!relayed) process.stdin.setRawMode(true);
  const input = relayed
    ? require("node:net").connect(process.env.STRAWVERSE_CLI_KEYS)
    : process.stdin;
  input.on("error", () => process.emit("SIGINT")); // the relay is gone
  input.on("data", (chunk) => {
    // The relay sends terminal resizes in-band: ESC ] sv;<cols>;<rows> BEL
    const text = chunk
      .toString("utf8")
      .replace(/\x1b\]sv;(\d+);(\d+)\x07/g, (_, c, r) => {
        term.columns = Number(c);
        term.rows = Number(r);
        return "";
      });
    if (text) term.keys.write(text);
  });
  // The relay closed (its window was closed): stop like Ctrl+C instead of downloading unseen.
  input.on("end", () => process.emit("SIGINT"));
  if (relayed) input.unref(); // the socket alone does not keep the command running
  readline.emitKeypressEvents(term.keys, { escapeCodeTimeout: 50 }); // a lone Esc = back, quickly
  term.keys.on("keypress", (_s, key) => {
    if (key?.ctrl && key.name === "c") process.emit("SIGINT");
  });
}

// Every exit after this point: give the terminal back its normal mode first.
function finish(code) {
  if (canAsk && !relayed) {
    try {
      process.stdin.setRawMode(false);
    } catch (_) {}
  }
  app.exit(code);
}

const menus = createMenus({
  keys: term.keys,
  write: (s) => process.stdout.write(s),
  size: termSize,
});

let statusShown = false;
function status(text) {
  if (!term.isTTY) return;
  const width = (termSize().columns || 80) - 1;
  process.stdout.write("\r" + text.slice(0, width).padEnd(width));
  statusShown = true;
}
function clearStatus() {
  if (!statusShown) return;
  process.stdout.write(
    "\r" + " ".repeat((termSize().columns || 80) - 1) + "\r",
  );
  statusShown = false;
}
function warn(text) {
  clearStatus();
  process.stderr.write(text + "\n");
}

app.on("second-instance", () => {
  warn(
    "The StrawVerse app was started, but it cannot open while the command line runs.",
  );
});
app.on("window-all-closed", () => {}); // the verification window closing must not end the CLI
// The backend only shows its (hidden) verification window when Cloudflare wants a human click.
let toldAboutCheck = false;
app.on("browser-window-created", (_e, win) => {
  win.on("show", () => {
    if (toldAboutCheck) return;
    toldAboutCheck = true;
    warn(
      'Cloudflare asks for a human check: click "Verify you are human" in the "StrawVerse - Verification" window.',
    );
  });
});

const backendDir = fs.existsSync(path.join(__dirname, "backend"))
  ? path.join(__dirname, "backend")
  : path.join(__dirname, "..", "backend");

// Dev layout: backend/ sits next to electron/, whose node_modules hold its dependencies.
const electronNodeModules = path.join(__dirname, "node_modules");
if (!Module.globalPaths.includes(electronNodeModules)) {
  Module.globalPaths.push(electronNodeModules);
}
const origNodeModulePaths = Module._nodeModulePaths;
Module._nodeModulePaths = function (from) {
  const paths = origNodeModulePaths.call(this, from);
  if (!paths.includes(electronNodeModules)) paths.push(electronNodeModules);
  return paths;
};

// No Discord "watching" status from the command line (the backend's own non-Electron stub).
const discordPath = require.resolve(path.join(backendDir, "utils", "discord"));
require.cache[discordPath] = {
  id: discordPath,
  filename: discordPath,
  loaded: true,
  exports: {
    StartDiscordRPC: async () => false,
    StopDiscordRPC: async () => false,
    UpdateDiscordRPC: async () => {},
  },
};

const failures = [];
const failedEpids = new Set();
const completedEpids = new Set();
global.sendToRenderer = (channel, payload) => {
  if (!payload) return;
  if (channel === "download-logger") {
    const total = Number(payload.totalSegments) || 0;
    const done = Number(payload.currentSegments) || 0;
    const pct = total > 0 ? ` ${Math.floor((done / total) * 100)}%` : "";
    const extra = [payload.downloadSpeed, payload.eta && `ETA ${payload.eta}`]
      .filter(Boolean)
      .join(", ");
    status(
      `${payload.caption || "Downloading"}${pct}${extra ? ` (${extra})` : ""}`,
    );
  } else if (channel === "download-complete") {
    if (payload.epid) completedEpids.add(String(payload.epid));
  } else if (channel === "download-error") {
    failures.push(payload.message || payload.title);
    if (payload.epid) failedEpids.add(String(payload.epid));
    warn(`Failed: ${payload.message || payload.title}`);
  }
};

const b = (p) => require(path.join(backendDir, p));
let api;
let settings;
let queue;

async function boot() {
  const { logger } = b("utils/AppLogger");
  // Backend logs still go to app.log; the terminal only gets them with --verbose.
  for (const t of logger.transports) {
    if (t.constructor?.name === "Console") t.silent = !opts.verbose;
  }

  await b("utils/db").initDatabase();
  b("utils/scrapper"); // sets global.axios, the HTTP client extensions use (with the Cloudflare check)
  settings = b("utils/settings");
  await settings.patchModulePaths();
  await settings.SettingsLoad();
  await settings.loadAllScrapers();
  queue = b("utils/queue");

  // The app's own routes, on a loopback port only this process can call.
  const express = require("express");
  const token = crypto.randomBytes(24).toString("hex");
  global.APP_ACCESS_TOKEN = token; // the downloader reports progress to /api/logger with it
  const server = express();
  server.use(express.json({ limit: "50mb" }));
  server.use((req, res, next) =>
    req.headers["x-strawverse-app-token"] === token
      ? next()
      : res.status(403).end(),
  );
  server.use(b("routes/system"));
  server.use(b("routes/downloads"));
  server.use(b("routes/media"));
  const listener = await new Promise((resolve, reject) => {
    const l = server.listen(0, "127.0.0.1", () => resolve(l));
    l.on("error", reject);
  });
  global.PORT = listener.address().port;

  // node:http, not fetch: fetch gives up after 5 minutes, and a source waiting
  // for the Cloudflare click can take longer than that.
  const http = require("node:http");
  api = (route, body = {}) =>
    new Promise((resolve, reject) => {
      const payload = JSON.stringify(body);
      const req = http.request(
        {
          host: "127.0.0.1",
          port: global.PORT,
          path: route,
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
            "x-strawverse-app-token": token,
          },
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("error", reject);
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            try {
              resolve(JSON.parse(text));
            } catch (_) {
              reject(
                new Error(
                  `${route} answered ${res.statusCode}: ${text.slice(0, 200)}`,
                ),
              );
            }
          });
        },
      );
      req.on("error", reject);
      req.end(payload);
    });
}

async function activeProvider() {
  const p = await settings.providerFetch("Anime");
  return p.provider.name;
}

// A title the way the app opens it: provider route, then its MAL id if the provider id is stale.
async function resolveTitle({ source, id }, malid = null) {
  let info = await api(`/api/info/Anime/${encodeURIComponent(source)}`, {
    id: String(id),
  });
  if (!info?.id && malid && source !== "mal") {
    info = await api("/api/info/Anime/mal", { id: String(malid) });
  }
  if (!info?.id || !info.provider || info.provider === "local source") {
    throw new Error(
      info?.message && info?.error
        ? info.message
        : "No installed source has this title.",
    );
  }
  return info;
}

async function fetchEpisodes(info) {
  const episodes = [];
  const downloaded = new Set();
  for (let page = 1; page <= 500; page++) {
    status(`Loading episodes (page ${page})...`);
    const res = await api("/api/info/items", {
      id: info.id,
      page,
      provider: info.provider,
      type: "Anime",
    });
    if (res?.error) throw new Error(res.message || "Could not load episodes");
    episodes.push(...(res?.episodes || []));
    for (const n of downloadedEpisodeNumbers(res?.DownloadedEpisodes)) {
      downloaded.add(n);
    }
    const more =
      res?.hasNextPage ?? (res?.totalPages ? page < res.totalPages : false);
    if (!more || !res?.episodes?.length) break;
  }
  clearStatus();
  return { episodes, downloaded };
}

function titleId(item) {
  const malid = item.malid || item.MalID;
  return malid ? String(malid) : `${item.provider}:${item.id}`;
}

async function cmdSearch() {
  const keyword = args.join(" ").trim();
  if (!keyword) throw new Error("Search for what? Example: search frieren");
  const res = await api("/api/list/Anime/search", {
    keyword,
    filters: { page: opts.page, keyword },
  });
  if (res?.error) throw new Error(res.message || res.error);
  const results = res?.results || [];
  if (results.length === 0) {
    out(
      opts.page > 1
        ? `No more results for "${keyword}" on page ${opts.page}.`
        : `Nothing found for "${keyword}".`,
    );
    return 0;
  }
  const rows = results.map((r) => ({
    id: titleId(r),
    type: r.type || "",
    eps: r.episodes || r.totalEpisodes || "?",
    year: r.year || "",
    title:
      r.title +
      (r.isMapped === false && !r.isUnmapped
        ? "  (not on an installed source)"
        : ""),
  }));
  const w = (k) => Math.max(k.length, ...rows.map((r) => String(r[k]).length));
  const widths = {
    id: w("id"),
    type: w("type"),
    eps: w("eps"),
    year: w("year"),
  };
  const line = (r) =>
    `${String(r.id).padEnd(widths.id)}  ${String(r.type).padEnd(widths.type)}  ${String(r.eps).padStart(widths.eps)}  ${String(r.year).padEnd(widths.year)}  ${r.title}`;
  out(
    line({ id: "id", type: "type", eps: "eps", year: "year", title: "title" }),
  );
  rows.forEach((r) => out(line(r)));
  if (res.hasNextPage) out(`\nMore results: add --page ${opts.page + 1}`);
  return 0;
}

function describeLangs(episodes) {
  const langs = new Set();
  for (const ep of episodes) {
    for (const l of Array.isArray(ep.langs) ? ep.langs : []) langs.add(l);
  }
  return [...langs];
}

async function cmdInfo() {
  if (!args[0]) throw new Error("Show what? Example: info 52991");
  const target = parseTitleId(args[0]);
  status("Loading title...");
  const info = await resolveTitle(target);
  const { episodes, downloaded } = await fetchEpisodes(info);
  const numbers = episodes.map((e) => Number(e.number));
  out(info.title || "(no title)");
  if (info.malid) out(`MyAnimeList: ${info.malid}`);
  out(`Source:      ${info.provider} (id ${info.id})`);
  if (info.status) out(`Status:      ${info.status}`);
  out(
    `Episodes:    ${episodes.length ? `${formatRanges(numbers)} (${episodes.length})` : "none listed"}`,
  );
  const langs = describeLangs(episodes);
  if (langs.length) out(`Audio:       ${langs.join(", ")}`);
  if (downloaded.size) {
    out(`Downloaded:  ${formatRanges([...downloaded])} (${downloaded.size})`);
  }
  return 0;
}

async function confirm(question) {
  if (!canAsk) return false;
  const answer = await menus.input(question);
  return /^y(es)?$/i.test(String(answer || "").trim());
}

async function qualitySetting() {
  return opts.quality || (await settings.settingfetch())?.quality || "1080p";
}

// Wait until the queue (this run's episodes and anything queued before) is done.
async function runQueue() {
  if (queue.isQueuePaused()) {
    out(
      inMenus
        ? "The download queue is paused, so nothing downloads now. Resume it under Download queue."
        : "The download queue is paused, so nothing downloads now. Run `queue resume` to start it.",
    );
    return 0;
  }
  const started = failures.length;
  let dropped = 0;
  let lastCount = -1;
  let pending = new Map();
  for (;;) {
    const items = (await queue.getQueue()) || [];
    // A line per finished episode, so logs (no live status line) show progress too.
    const now = new Map(items.map((i) => [String(i.epid), i]));
    for (const [epid, item] of pending) {
      if (now.has(epid) || failedEpids.has(epid)) continue;
      clearStatus();
      if (completedEpids.has(epid)) {
        out(`Done: ${item.Title} EP ${epNum(item.EpNum)}`);
      } else {
        dropped++;
        warn(
          `Removed from the queue: ${item.Title} EP ${epNum(item.EpNum)} (details in app.log)`,
        );
      }
    }
    pending = now;
    if (items.length === 0) break;
    if (items.length !== lastCount && !statusShown) {
      status(`${items.length} in the queue...`);
    }
    lastCount = items.length;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  clearStatus();
  const failed = failures.length - started + dropped;
  out(
    failed
      ? `Queue finished with ${plural(failed, "failed download")}.`
      : "Queue finished.",
  );
  return failed ? 1 : 0;
}

async function cmdDownload() {
  if (!args[0]) throw new Error("Download what? Example: download 59978");
  const target = parseTitleId(args[0]);
  const subDub = opts.dub ? "dub" : "sub";
  status("Loading title...");
  const info = await resolveTitle(target);
  const { episodes, downloaded } = await fetchEpisodes(info);
  if (episodes.length === 0)
    throw new Error(`${info.title}: no episodes listed.`);

  const langs = describeLangs(episodes);
  if (langs.length && !langs.includes(subDub)) {
    throw new Error(
      `${info.title} has no ${subDub} on ${info.provider} (only ${langs.join(", ")}).`,
    );
  }

  let selected = episodes;
  if (opts.episodeSet) {
    selected = episodes.filter((e) => opts.episodeSet.has(Number(e.number)));
    const listed = new Set(episodes.map((e) => Number(e.number)));
    const missing = [...opts.episodeSet].filter((n) => !listed.has(n));
    if (missing.length) {
      warn(`Not on ${info.provider}: episode ${formatRanges(missing)}`);
    }
    if (selected.length === 0) throw new Error("None of those episodes exist.");
  }

  const todo = selected.filter((e) => !downloaded.has(Number(e.number)));
  const quality = await qualitySetting();
  const size = estimateSize([todo.length], quality);
  out(`${info.title} (${info.provider}, ${subDub}, ${quality})`);
  out(
    `Episodes:    ${formatRanges(todo.map((e) => e.number)) || "none"} (${todo.length}${todo.length ? `, about ${size.text}` : ""})`,
  );
  const skipped = selected.length - todo.length;
  if (skipped) out(`Skipped:     ${skipped} already downloaded`);
  if (opts.dryRun) {
    out("Dry run: nothing was queued.");
    return 0;
  }
  if (todo.length === 0) {
    out("Nothing to download.");
    return 0;
  }

  return queueEpisodes(info, todo, subDub);
}

// Queue these episodes of one title and download them (with the rest of the queue).
async function queueEpisodes(info, episodes, subDub) {
  await queue.loadQueue();
  const res = await api("/api/download/Anime/Multi", {
    id: info.id,
    Episodes: episodes.map((e) => ({ ...e })),
    Title: info.title,
    provider: info.provider,
    malid: info.malid || info.MalID || null,
    SubDub: subDub,
    quality: opts.quality || null,
  });
  out(res?.message || "Queued.");
  if (!res?.successCount) return res?.error ? 1 : 0;
  return runQueue();
}

// Every title of the active source (with a search: the matching ones), across all pages.
async function scanSource(keyword) {
  const provider = await activeProvider();
  const seen = new Set();
  const titles = [];
  let prevKeys = null;
  for (let page = 1; page <= 10000; page++) {
    status(
      `Scanning ${provider}: page ${page}, ${titles.length} titles so far...`,
    );
    const res = await api(
      `/api/list/Anime/ext:${encodeURIComponent(provider)}`,
      {
        keyword: keyword || undefined,
        filters: { page, limit: 500, ...(keyword ? { keyword } : {}) },
      },
    );
    if (res?.error) throw new Error(res.message || res.error);
    const results = Array.isArray(res?.results) ? res.results : [];
    const keys = results.map((r) => `${r.provider || ""}:${r.id}`);
    results.forEach((r, i) => {
      if (seen.has(keys[i])) return;
      seen.add(keys[i]);
      titles.push(r);
    });
    // Stop on the last page, or when a source ignores the page number and sends the same page again.
    const pageKeys = keys.join("|");
    if (!results.length || !res.hasNextPage || pageKeys === prevKeys) break;
    prevKeys = pageKeys;
  }
  clearStatus();
  return { provider, titles };
}

async function cmdDownloadAll() {
  const keyword = args.join(" ").trim();
  const subDub = opts.dub ? "dub" : "sub";
  const { provider, titles: found } = await scanSource(keyword);
  const titles = found.filter((t) => !(t.isMapped === false && !t.isUnmapped));
  if (titles.length === 0) {
    out(
      keyword
        ? `Nothing on ${provider} matches "${keyword}".`
        : `${provider} lists no titles.`,
    );
    return 0;
  }
  const quality = await qualitySetting();
  const size = estimateSize(
    titles.map((t) => t.episodes),
    quality,
  );
  out(
    `${plural(titles.length, "title")} on ${provider}${keyword ? ` matching "${keyword}"` : ""}.`,
  );
  out(
    `Estimated size: about ${size.text} (${plural(size.episodes, "episode")} at ${quality}, roughly ${size.mbPerEpisode} MB each` +
      (size.unknown
        ? `; ${plural(size.unknown, "title")} without an episode count counted as 12`
        : "") +
      "). Check your free disk space first.",
  );
  out("Episodes you already downloaded or queued are skipped.");
  if (opts.dryRun) {
    out("");
    titles.forEach((t) =>
      out(
        `${titleId(t).padEnd(12)} ${String(t.episodes || "?").padStart(4)} eps  ${t.title}`,
      ),
    );
    out("\nDry run: nothing was queued.");
    return 0;
  }
  if (!opts.yes) {
    if (!canAsk) {
      throw new Error(
        "download-all needs --yes when it cannot ask (no terminal input).",
      );
    }
    const ok = await confirm(
      `Download every episode of ${titles.length === 1 ? "this title" : `these ${plural(titles.length, "title")}`} (${subDub})? [y/N] `,
    );
    if (!ok) {
      out("Cancelled.");
      return 0;
    }
  }

  return queueTitles(titles, subDub);
}

// Queue every episode of these catalog titles, then download them.
async function queueTitles(titles, subDub) {
  await queue.loadQueue();
  let queued = 0;
  const failed = [];
  for (let i = 0; i < titles.length; i++) {
    const t = titles[i];
    status(`Queuing ${i + 1}/${titles.length}: ${t.title}`);
    try {
      const source = t.provider && t.provider !== "mal" ? t.provider : "mal";
      const info = await resolveTitle({ source, id: t.id }, t.malid || t.MalID);
      const res = await api("/api/download/Anime/Multi", {
        id: info.id,
        Episodes: "all",
        Title: info.title || t.title,
        provider: info.provider,
        malid: info.malid || info.MalID || null,
        SubDub: subDub,
        quality: opts.quality || null,
      });
      queued += res?.successCount || 0;
      if (
        res?.error &&
        !res?.successCount &&
        !/already/i.test(res?.message || "")
      ) {
        failed.push(t.title);
      }
    } catch (err) {
      failed.push(t.title);
    }
  }
  clearStatus();
  out(`${plural(queued, "episode")} added to the queue.`);
  if (failed.length) {
    warn(
      `Could not queue ${plural(failed.length, "title")}: ${failed.join(", ")}. Open them in the app to pick a source.`,
    );
  }
  if (queued === 0) return failed.length ? 1 : 0;
  const code = await runQueue();
  return failed.length ? 1 : code;
}

// The queue as stored (what the app's Downloads page shows), without starting it.
async function readQueue() {
  const { queryAll, getKeyValue, unwrapJson } = b("utils/db");
  const rows = await queryAll(
    "SELECT Title, EpNum, SubDub FROM DownloadQueue ORDER BY added_at ASC",
  );
  const paused = /^(true|1)$/i.test(
    String(unwrapJson(await getKeyValue("Settings", "isQueuePaused"))),
  );
  return { rows, paused };
}

async function cmdQueue() {
  const sub = args[0];
  if (sub === "run" || sub === "resume") {
    await queue.loadQueue();
    if (sub === "resume" && queue.isQueuePaused()) await queue.resumeQueue();
    return runQueue();
  }
  if (sub)
    throw new Error(
      `Unknown queue command "${sub}" (use: queue, queue run, queue resume)`,
    );
  const { rows, paused } = await readQueue();
  if (!rows.length) {
    out("The download queue is empty.");
    return 0;
  }
  out(`${rows.length} in the download queue${paused ? " (paused)" : ""}:`);
  for (const r of rows) {
    out(`  ${r.Title}  EP ${epNum(r.EpNum)}${r.SubDub ? `  ${r.SubDub}` : ""}`);
  }
  out(`\nRun \`queue ${paused ? "resume" : "run"}\` to download them.`);
  return 0;
}

// ---- Menus (no command given) ---------------------------------------------

let inMenus = false;

async function showError(err) {
  clearStatus();
  out(`\nError: ${err.message}`);
  await menus.waitKey();
}

// Downloads print their progress like the commands do; then back to the menu.
async function runAndWait(fn) {
  menus.clear();
  await fn();
  await menus.waitKey("Press any key to go back");
}

function resultLabel(r) {
  const bits = [
    r.type,
    (r.episodes || r.totalEpisodes) && `${r.episodes || r.totalEpisodes} eps`,
    r.year,
  ].filter(Boolean);
  return `${r.title}${bits.length ? `  (${bits.join(", ")})` : ""}`;
}

async function menuSearch() {
  const keyword = (
    await menus.input("Search anime (Esc to go back): ")
  )?.trim();
  if (!keyword) return;
  const results = [];
  let page = 0;
  let hasNext = true;
  const loadPage = async () => {
    status(`Searching "${keyword}"...`);
    const res = await api("/api/list/Anime/search", {
      keyword,
      filters: { page: ++page, keyword },
    });
    clearStatus();
    if (res?.error) throw new Error(res.message || res.error);
    const found = res?.results || [];
    results.push(...found);
    hasNext = Boolean(res?.hasNextPage) && found.length > 0;
  };
  await loadPage();
  if (!results.length) {
    out(`\nNothing found for "${keyword}".`);
    await menus.waitKey();
    return;
  }
  let cursor = 0;
  for (;;) {
    const items = results.map((r, i) => {
      const notOnSource = r.isMapped === false && !r.isUnmapped;
      return {
        label:
          resultLabel(r) +
          (notOnSource ? "  - not on an installed source" : ""),
        value: i,
        disabled: notOnSource,
      };
    });
    if (hasNext) items.push({ label: "More results...", value: "more" });
    const choice = await menus.select({
      header: `Search: ${keyword}`,
      items,
      cursor,
    });
    if (choice === QUIT) return QUIT;
    if (choice === null) return;
    if (choice === "more") {
      cursor = results.length;
      await loadPage();
      continue;
    }
    cursor = choice;
    const r = results[choice];
    const source = r.provider && r.provider !== "mal" ? r.provider : "mal";
    try {
      if (
        (await menuTitle({ source, id: r.id }, r.malid || r.MalID)) === QUIT
      ) {
        return QUIT;
      }
    } catch (err) {
      await showError(err);
    }
  }
}

async function menuTitle(target, malid) {
  menus.clear();
  status("Loading title...");
  const info = await resolveTitle(target, malid);
  let { episodes, downloaded } = await fetchEpisodes(info);
  const langs = describeLangs(episodes);
  let subDub = langs.length && !langs.includes("sub") ? langs[0] : "sub";
  const quality = await qualitySetting();
  let cursor = 0;
  for (;;) {
    const missing = episodes.filter((e) => !downloaded.has(Number(e.number)));
    const header = [
      info.title || "(no title)",
      `Source: ${info.provider}${info.malid ? `   MyAnimeList: ${info.malid}` : ""}`,
      `Episodes: ${episodes.length ? `${formatRanges(episodes.map((e) => e.number))} (${episodes.length})` : "none listed"}`,
      `Downloaded: ${downloaded.size ? `${formatRanges([...downloaded])} (${downloaded.size})` : "none"}`,
      `Audio: ${subDub}   Quality: ${quality}`,
    ].join("\n");
    const items = [];
    if (missing.length) {
      items.push({
        label: `Download missing episodes (${missing.length}, about ${estimateSize([missing.length], quality).text})`,
        value: "missing",
      });
    }
    if (episodes.length)
      items.push({ label: "Choose episodes...", value: "choose" });
    if (langs.includes("sub") && langs.includes("dub")) {
      items.push({
        label: `Switch to ${subDub === "sub" ? "dub" : "sub"}`,
        value: "lang",
      });
    }
    items.push({ label: "Back", value: null });
    const choice = await menus.select({ header, items, cursor });
    if (choice === QUIT) return QUIT;
    if (choice === null) return;
    cursor = items.findIndex((i) => i.value === choice);
    let toQueue = null;
    if (choice === "lang") subDub = subDub === "sub" ? "dub" : "sub";
    else if (choice === "missing") toQueue = missing;
    else if (choice === "choose") {
      toQueue = await menus.multiSelect({
        header: `${info.title}: pick episodes (${subDub})`,
        items: episodes.map((e) => ({
          label:
            `EP ${epNum(e.number)}` +
            (e.title && e.title !== `Episode ${e.number}`
              ? `  ${e.title}`
              : "") +
            (downloaded.has(Number(e.number)) ? "  (downloaded)" : ""),
          value: e,
        })),
      });
    }
    if (toQueue && toQueue.length) {
      await runAndWait(() => queueEpisodes(info, toQueue, subDub));
      ({ episodes, downloaded } = await fetchEpisodes(info)); // what is downloaded now
      cursor = 0;
    }
  }
}

async function menuQueue() {
  for (;;) {
    const { rows, paused } = await readQueue();
    const header = rows.length
      ? `Download queue: ${plural(rows.length, "episode")}${paused ? " (paused)" : ""}\n` +
        rows
          .slice(0, 8)
          .map((r) => `  ${r.Title}  EP ${epNum(r.EpNum)}`)
          .join("\n") +
        (rows.length > 8 ? `\n  ... and ${rows.length - 8} more` : "")
      : "The download queue is empty.";
    const items = [];
    if (rows.length) {
      items.push({
        label: paused ? "Resume and download" : "Download now",
        value: "run",
      });
    }
    items.push({ label: "Back", value: null });
    const choice = await menus.select({ header, items });
    if (choice === QUIT) return QUIT;
    if (choice === null) return;
    await runAndWait(async () => {
      await queue.loadQueue();
      if (queue.isQueuePaused()) await queue.resumeQueue();
      await runQueue();
    });
  }
}

async function menuDownloadAll() {
  const provider = await activeProvider();
  const keyword = (
    await menus.input(
      `Download every title on ${provider} matching (Enter for all, Esc to go back): `,
    )
  )?.trim();
  if (keyword === undefined) return; // Esc
  const { titles: found } = await scanSource(keyword);
  const titles = found.filter((t) => !(t.isMapped === false && !t.isUnmapped));
  const scope = `on ${provider}${keyword ? ` matching "${keyword}"` : ""}`;
  if (!titles.length) {
    out(`\nNo titles ${scope}.`);
    await menus.waitKey();
    return;
  }
  const quality = await qualitySetting();
  const size = estimateSize(
    titles.map((t) => t.episodes),
    quality,
  );
  const header = [
    `${plural(titles.length, "title")} ${scope}.`,
    `Estimated size: about ${size.text} (${plural(size.episodes, "episode")} at ${quality}). Check your free disk space first.`,
    "Episodes you already downloaded or queued are skipped.",
  ].join("\n");
  let cursor = 0;
  for (;;) {
    const items = [
      { label: "Show the titles", value: "list" },
      { label: "Download everything (sub)", value: "sub" },
      { label: "Download everything (dub)", value: "dub" },
      { label: "Back", value: null },
    ];
    const choice = await menus.select({ header, items, cursor });
    if (choice === QUIT) return QUIT;
    if (choice === null) return;
    cursor = items.findIndex((i) => i.value === choice);
    if (choice === "list") {
      let at = 0;
      for (;;) {
        const pick = await menus.select({
          header: `${plural(titles.length, "title")} ${scope}`,
          items: titles.map((t, i) => ({
            label: `${t.title}  (${t.episodes || "?"} eps)`,
            value: i,
          })),
          cursor: at,
        });
        if (pick === QUIT) return QUIT;
        if (pick === null) break;
        at = pick;
        const t = titles[pick];
        const source = t.provider && t.provider !== "mal" ? t.provider : "mal";
        try {
          if (
            (await menuTitle({ source, id: t.id }, t.malid || t.MalID)) === QUIT
          ) {
            return QUIT;
          }
        } catch (err) {
          await showError(err);
        }
      }
      continue;
    }
    await runAndWait(() => queueTitles(titles, choice));
    return;
  }
}

async function runMenus() {
  inMenus = true;
  const provider = await activeProvider().catch(() => "the source");
  let cursor = 0;
  for (;;) {
    const { rows } = await readQueue();
    const items = [
      { label: "Search anime", value: "search" },
      { label: `Download queue (${rows.length})`, value: "queue" },
      { label: `Download everything on ${provider}...`, value: "all" },
      { label: "Quit", value: QUIT },
    ];
    const choice = await menus.select({
      header: "StrawVerse",
      items,
      cursor,
    });
    if (choice === QUIT || choice === null) break;
    cursor = items.findIndex((i) => i.value === choice);
    try {
      const action = {
        search: menuSearch,
        queue: menuQueue,
        all: menuDownloadAll,
      }[choice];
      if ((await action()) === QUIT) break;
    } catch (err) {
      await showError(err);
    }
  }
  menus.clear();
  return 0;
}

const COMMANDS = {
  search: cmdSearch,
  info: cmdInfo,
  download: cmdDownload,
  "download-all": cmdDownloadAll,
  queue: cmdQueue,
};

process.on("SIGINT", () => {
  warn(
    "\nStopped. Unfinished episodes stay in the queue: run `queue run` or open the app to continue.",
  );
  try {
    b("utils/ffmpeg")
      .terminateAll()
      .catch(() => {});
  } catch (_) {}
  finish(130);
});

app.whenReady().then(async () => {
  let code = 0;
  try {
    const run = command ? COMMANDS[command] : runMenus;
    if (!run) {
      throw new Error(
        `Unknown command "${command}". Run with --help for usage.`,
      );
    }
    await boot();
    code = await run();
  } catch (err) {
    clearStatus();
    process.stderr.write(`Error: ${err.message}\n`);
    code = 1;
  }
  finish(code ?? 0);
});
