// StrawVerse command line: search, inspect and download anime without opening the app window.
// Runs on Electron, not plain Node: sources behind Cloudflare need its browser to pass the check.
//   dev:       npm run cli -- <command>      (from the repository root; no command = menus)
//   installed: strawverse-cli <command> (Windows), strawverse --cli -- <command> (Linux, macOS)
const { app } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const Module = require("node:module");
const crypto = require("node:crypto");
const {
  createMenus,
  makeColors,
  progressBar,
  plainText,
  logo,
  QUIT,
} = require("./cli-menu");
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
      : gb >= 10
        ? `${Math.ceil(gb)} GB`
        : gb >= 1
          ? `${(Math.ceil(gb * 10) / 10).toFixed(1)} GB` // one season: 1.1 GB, not 2 GB
          : `${mb} MB`;
  return { text, episodes, unknown, mbPerEpisode };
}

// The downloader appends retry notes to the episode caption; split them off so they
// can be shown calmly. segment: a segment being retried; secondPass: how many get a last try.
const RETRY_NOTES = [
  [/Download error on segment (\d+)! Retrying.*$/, "segment"],
  [/Segment (\d+) failed, will retry after the rest finish.*$/, "segment"],
  [/Retrying (\d+) failed segment\(s\) one by one.*$/, "secondPass"],
];
function splitRetryNote(caption) {
  const text = String(caption || "");
  for (const [re, kind] of RETRY_NOTES) {
    const m = re.exec(text);
    if (m) {
      return {
        base: text.slice(0, m.index).trimEnd(),
        segment: kind === "segment" ? Number(m[1]) : null,
        secondPass: kind === "secondPass" ? Number(m[1]) : 0,
      };
    }
  }
  return { base: text, segment: null, secondPass: 0 };
}

// "1.2.0" < "1.10"? Numeric parts, missing ones count as 0.
function versionBelow(current, latest) {
  if (!current || !latest) return false;
  const a = String(current)
    .replace(/^v/, "")
    .split(".")
    .map((n) => parseInt(n, 10) || 0);
  const b = String(latest)
    .replace(/^v/, "")
    .split(".")
    .map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0);
  }
  return false;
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
  versionBelow,
  splitRetryNote,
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

let inMenus = false; // set by runMenus
let onDownloadScreen = false; // in the menus, progress shows only on a download screen

// In the menus, printed lines line up with the menu text.
const indent = (line) =>
  inMenus ? String(line).replace(/^(\n*)(?=.)/, "$1  ") : String(line);

function out(line = "") {
  process.stdout.write(indent(line) + "\n");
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
// No GPU needed, and no GPU helper process: on Linux, closing the terminal hangs that up too,
// and Chromium then aborts ("GPU process isn't usable") instead of exiting.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("in-process-gpu");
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

// Colors only on a terminal, and never with NO_COLOR (https://no-color.org).
const c = makeColors(term.isTTY && !process.env.NO_COLOR);
const menus = createMenus({
  keys: term.keys,
  write: (s) => process.stdout.write(s),
  size: termSize,
  colors: c,
});

let statusShown = false;
let statusHeld = false; // a question is on the status line (cancel a download)
function status(text) {
  if (!term.isTTY || statusHeld) return;
  const width = (termSize().columns || 80) - 1;
  const visible = plainText(text);
  process.stdout.write(
    "\r" +
      (visible.length > width
        ? visible.slice(0, width)
        : text + " ".repeat(width - visible.length)),
  );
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
  process.stderr.write(indent(text) + "\n");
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
// Set when the user cancels downloads from the menus: "clear" (empty the queue) or "pause".
let cancelling = null;

// Segments being retried for the episode on screen, so retries show as one calm note.
const retries = { epid: null, segments: new Set(), secondPass: 0, at: 0 };

global.sendToRenderer = (channel, payload) => {
  if (!payload) return;
  if (channel === "download-logger") {
    // Segments still in flight after a pause or cancel report late; don't draw them over a menu.
    if ((inMenus && !onDownloadScreen) || cancelling) return;
    const { base, segment, secondPass } = splitRetryNote(
      payload.caption || "Downloading",
    );
    if (String(payload.epid) !== retries.epid) {
      retries.epid = String(payload.epid);
      retries.segments.clear();
      retries.secondPass = 0;
    }
    if (segment !== null) retries.segments.add(segment);
    if (secondPass) retries.secondPass = secondPass;
    if (segment !== null || secondPass) retries.at = Date.now();
    const total = Number(payload.totalSegments) || 0;
    const done = Number(payload.currentSegments) || 0;
    // Retries are normal on a slow server; the note goes away when they stop.
    const recent = Date.now() - retries.at < 15000 && done < total;
    const note = !recent
      ? ""
      : retries.secondPass
        ? `retrying ${plural(retries.secondPass, "segment")} once more`
        : retries.segments.size
          ? `retrying ${plural(retries.segments.size, "segment")} (slow server)`
          : "";
    const pct = (cells) =>
      total > 0
        ? ` ${progressBar(done / total, cells, c)} ${Math.floor((done / total) * 100)}%`
        : "";
    const extra = [payload.downloadSpeed, payload.eta && `ETA ${payload.eta}`]
      .filter(Boolean)
      .join(", ");
    // Too long for the line: drop speed/ETA, use a shorter bar, then shorten the title; keep the note.
    const lead = inMenus ? `  ${c.pink("►")} ` : "";
    const noteText = note ? `  ${c.yellow(`· ${note}`)}` : "";
    const more = extra ? c.dim(`  ${extra}`) : "";
    const room = (termSize().columns || 80) - 1;
    const width = (s) => plainText(s).length;
    const fits = width(lead + base + pct(20) + noteText + more) <= room;
    const tail = (fits ? pct(20) : pct(10)) + noteText;
    const left = room - width(lead + tail);
    const title =
      fits || base.length <= left
        ? base
        : `${base.slice(0, Math.max(10, left - 1))}…`;
    status(lead + title + tail + (fits ? more : ""));
  } else if (channel === "download-complete") {
    if (payload.epid) completedEpids.add(String(payload.epid));
  } else if (channel === "download-error") {
    if (cancelling) return; // stopped on purpose, not a failure
    failures.push(payload.message || payload.title);
    if (payload.epid) failedEpids.add(String(payload.epid));
    warn(`${c.red("Failed:")} ${payload.message || payload.title}`);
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

  // Search and source lists read the app's title database, which the app refreshes at
  // every start. Do the same; on a first run there is none yet, so wait for it then.
  const update = b("utils/mappingUpdater")
    .checkForMappingUpdates()
    .catch((err) =>
      logger.warn(`[cli] Title database update failed: ${err.message}`),
    );
  const hasTitles = await b("utils/db")
    .mappingQueryOne("SELECT 1 AS ok FROM anime LIMIT 1")
    .catch(() => null);
  if (!hasTitles) {
    status("Downloading the title database (first run only)...");
    await update;
    clearStatus();
  }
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
  if (cancelling) return finishCancel();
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
        out(
          `${inMenus ? c.green("● ") : ""}${c.green("Done:")} ${item.Title} EP ${epNum(item.EpNum)}`,
        );
      } else if (!cancelling) {
        dropped++;
        warn(
          `Removed from the queue: ${item.Title} EP ${epNum(item.EpNum)} (details in app.log)`,
        );
      }
    }
    pending = now;
    if (cancelling) return finishCancel();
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
      ? `${inMenus ? c.red("■ ") : ""}Queue finished with ${plural(failed, "failed download")}.`
      : `${inMenus ? c.green("● ") : ""}${c.bold("Queue finished.")}`,
  );
  return failed ? 1 : 0;
}

// Make the cancel stick (episodes queued after it too) and say what happened.
async function finishCancel() {
  // The running episode stops at its next segment; give it a moment so the report is true.
  // A segment stuck in retries can take longer, then it stops by itself afterwards.
  for (let i = 0; i < 20 && queue.isWorkerBusy(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const stillStopping = queue.isWorkerBusy();
  // removeQueue() with no epid empties everything, the running episode too (the app's
  // "remove all" keeps that one).
  if (cancelling === "clear") await queue.removeQueue();
  else if (!queue.isQueuePaused()) await queue.pauseQueue();
  clearStatus();
  const left = ((await queue.getQueue()) || []).length;
  out(
    cancelling === "clear"
      ? `${c.yellow("■")} Cancelled. The download queue is empty.`
      : `${c.yellow("■")} Paused. ${plural(left, "episode")} ${left === 1 ? "stays" : "stay"} in the queue: resume under Download queue.`,
  );
  if (stillStopping) {
    out(
      c.dim(
        "The current episode stops as soon as its last segments come back.",
      ),
    );
  }
  return 0;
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
    if (cancelling) break;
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

const crumbs = (...parts) => parts.filter(Boolean).join("  ›  ");
const BACK = { label: "Back", icon: "«", color: "dim", value: null };

async function showError(err) {
  clearStatus();
  out(`\n${c.red("■ Error:")} ${err.message}`);
  await menus.waitKey();
}

// Downloads print their progress like the commands do; then back to the menu.
// Esc while downloading asks: clear the queue, pause it, or keep going.
async function runAndWait(title, fn) {
  menus.screen(title);
  out(`${c.key(" esc ")} ${c.dim("cancel")}`);
  out("");
  let asking = false;
  const ask = `${c.yellow("■")} Stop downloading?  ${c.key(" y ")} ${c.dim("cancel all")}  ${c.key(" p ")} ${c.dim("pause")}  ${c.key(" other key ")} ${c.dim("keep going")}`;
  const onKey = (_s, k = {}) => {
    if (cancelling) return;
    if (!asking) {
      if (k.name !== "escape") return;
      asking = true;
      clearStatus();
      statusHeld = true;
      process.stdout.write(indent(ask));
      return;
    }
    asking = false;
    process.stdout.write("\r\x1b[2K");
    statusHeld = false;
    if (k.name === "y") cancelling = "clear";
    else if (k.name === "p") cancelling = "pause";
    if (cancelling) {
      status(
        `  ${c.yellow("►")} ${cancelling === "clear" ? "Cancelling" : "Pausing"}...`,
      );
      // Stop right away; runQueue notices and reports.
      (cancelling === "clear" ? queue.removeQueue() : queue.pauseQueue()).catch(
        () => {},
      );
    }
  };
  term.keys.on("keypress", onKey);
  onDownloadScreen = true;
  try {
    await fn();
  } finally {
    term.keys.off("keypress", onKey);
    statusHeld = false;
    onDownloadScreen = false;
  }
  await menus.waitKey("back to the menu");
  cancelling = null; // late error reports of the stopped episode stay quiet until here
}

// The first lines of a text, wrapped to the terminal.
function wrapLines(text, width, maxLines) {
  const words = String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ");
  const lines = [];
  let line = "";
  for (const word of words) {
    if (!word) continue;
    if (line && (line + " " + word).length > width) {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    } else line = line ? `${line} ${word}` : word;
  }
  if (lines.length < maxLines && line) lines.push(line);
  else if (lines.length === maxLines) lines[maxLines - 1] += " …";
  return lines;
}

// Small colored labels: " pahe "  " 1080p ".
const chips = (...labels) =>
  labels
    .filter(Boolean)
    .map((l, i) =>
      (i % 2 ? c.chip(60, 48, 100) : c.chip(91, 60, 170))(` ${l} `),
    )
    .join(" ");

const notOnSource = (r) => r.isMapped === false && !r.isUnmapped;

function resultHint(r) {
  const eps = r.episodes || r.totalEpisodes;
  return [
    r.type,
    eps && `${eps} eps`,
    r.year,
    notOnSource(r) && "not on an installed source",
  ]
    .filter(Boolean)
    .join(" · ");
}

async function menuSearch() {
  const keyword = (
    await menus.input("Search anime:", {
      title: "Search",
      panel: {
        title: "Search",
        lines: [
          "The same search as the app.",
          c.dim("Tip: add the season, e.g. frieren season 2."),
        ],
      },
    })
  )?.trim();
  if (!keyword) return;
  const results = [];
  let page = 0;
  let hasNext = true;
  const loadPage = async () => {
    status(`${c.pink("►")} Searching "${keyword}"...`);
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
    out(`\n${c.yellow("■")} Nothing found for "${keyword}".`);
    await menus.waitKey();
    return;
  }
  const trail = crumbs("Search", `"${keyword}"`);
  let cursor = 0;
  for (;;) {
    const items = results.map((r, i) => ({
      label: r.title,
      hint: resultHint(r),
      icon: "►",
      color: "pink",
      value: i,
      disabled: notOnSource(r),
    }));
    if (hasNext) {
      items.push({
        label: "More results",
        icon: "▼",
        color: "dim",
        value: "more",
      });
    }
    items.push(BACK);
    const choice = await menus.select({
      title: trail,
      header: `${c.bold(plural(results.length, "result"))}${c.dim(hasNext ? " so far" : "")} ${c.dim(`for "${keyword}"`)}`,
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
      const done = await menuTitle(
        { source, id: r.id },
        r.malid || r.MalID,
        trail,
      );
      if (done === QUIT) return QUIT;
    } catch (err) {
      await showError(err);
    }
  }
}

async function menuTitle(target, malid, trail) {
  menus.screen(trail);
  status(`${c.pink("►")} Loading title...`);
  const info = await resolveTitle(target, malid);
  let { episodes, downloaded } = await fetchEpisodes(info);
  const langs = describeLangs(episodes);
  let subDub = langs.length && !langs.includes("sub") ? langs[0] : "sub";
  const quality = await qualitySetting();
  const title = info.title || "(no title)";
  const about = (n) => `about ${estimateSize([n], quality).text}`;
  let cursor = 0;
  for (;;) {
    const total = episodes.length;
    const missing = episodes.filter((e) => !downloaded.has(Number(e.number)));
    const have = total - missing.length;
    const meta = [
      info.type,
      info.status,
      info.year || info.releaseDate,
      total ? plural(total, "episode") : "no episodes listed",
      info.malid && `MAL ${info.malid}`,
    ].filter(Boolean);
    const width = Math.min(100, termSize().columns - 3) - 4;
    const lines = [
      c.dim(meta.join(" · ")),
      ...wrapLines(info.description, width, 2).map((l) => c.dim(l)),
      "",
      total
        ? `${progressBar(have / total, 28, c)}  ${
            have === total
              ? c.green(`● All ${total} downloaded`)
              : `${c.bold(String(have))} of ${total} downloaded`
          }`
        : c.yellow("This source lists no episodes for it."),
      chips(info.provider, subDub, quality),
    ];
    const items = [];
    if (total && have === 0) {
      items.push({
        label: total === 1 ? "Download" : "Download this season",
        hint: `${plural(total, "episode")} · ${about(total)}`,
        icon: "↓",
        color: "green",
        value: "missing",
      });
    }
    if (have > 0 && missing.length) {
      items.push({
        label: "Download missing episodes",
        hint: `${missing.length} of ${total}: ${formatRanges(missing.map((e) => e.number))} · ${about(missing.length)}`,
        icon: "↓",
        color: "yellow",
        value: "missing",
      });
    }
    if (total > 1) {
      items.push({
        label: "Choose episodes",
        hint: "tick the ones you want",
        icon: "≡",
        value: "choose",
      });
    }
    if (langs.includes("sub") && langs.includes("dub")) {
      items.push({
        label: `Audio: ${subDub}`,
        hint: `switch to ${subDub === "sub" ? "dub" : "sub"}`,
        icon: "♪",
        color: "pink",
        value: "lang",
      });
    }
    items.push(BACK);
    const choice = await menus.select({
      title: crumbs(trail, title),
      panel: { title, lines },
      items,
      cursor,
    });
    if (choice === QUIT) return QUIT;
    if (choice === null) return;
    cursor = items.findIndex((i) => i.value === choice);
    let toQueue = null;
    if (choice === "lang") subDub = subDub === "sub" ? "dub" : "sub";
    else if (choice === "missing") toQueue = missing;
    else if (choice === "choose") {
      toQueue = await menus.multiSelect({
        title: crumbs(trail, title, "Episodes"),
        confirmLabel: (n) =>
          n ? `Download ${plural(n, "episode")}` : "Download ticked episodes",
        panel: {
          title,
          lines: [
            `${chips(subDub, quality)}  ${c.dim("downloaded episodes are skipped")}`,
          ],
        },
        items: episodes.map((e) => {
          const have = downloaded.has(Number(e.number));
          return {
            label: `Episode ${epNum(e.number)}`,
            hint: [
              e.title && e.title !== `Episode ${e.number}` && e.title,
              have && "downloaded",
            ]
              .filter(Boolean)
              .join(" · "),
            hintColor: have ? "green" : "dim",
            value: e,
          };
        }),
      });
      if (toQueue) {
        toQueue = toQueue.filter((e) => !downloaded.has(Number(e.number)));
      }
    }
    if (toQueue && toQueue.length) {
      await runAndWait(crumbs(title, "Downloading"), () =>
        queueEpisodes(info, toQueue, subDub),
      );
      ({ episodes, downloaded } = await fetchEpisodes(info)); // what is downloaded now
      cursor = 0;
    }
  }
}

async function menuQueue() {
  for (;;) {
    const { rows, paused } = await readQueue();
    const shown = Math.max(3, termSize().rows - 14);
    const lines = rows.length
      ? [
          `${c.bold(plural(rows.length, "episode"))} waiting${paused ? `  ${c.chip(161, 98, 7)(" paused ")}` : ""}`,
          "",
          ...rows
            .slice(0, shown)
            .map(
              (r) =>
                `${c.accent("•")} ${r.Title}  ${c.dim(`EP ${epNum(r.EpNum)}${r.SubDub ? ` · ${r.SubDub}` : ""}`)}`,
            ),
          ...(rows.length > shown
            ? [c.dim(`… and ${rows.length - shown} more`)]
            : []),
        ]
      : [c.dim("The download queue is empty.")];
    const items = [];
    if (rows.length) {
      items.push({
        label: paused ? "Resume and download" : "Download now",
        icon: "►",
        color: "green",
        value: "run",
      });
    }
    items.push(BACK);
    const choice = await menus.select({
      title: "Download queue",
      panel: { title: "Download queue", lines },
      items,
    });
    if (choice === QUIT) return QUIT;
    if (choice === null) return;
    await runAndWait(crumbs("Download queue", "Downloading"), async () => {
      await queue.loadQueue();
      if (queue.isQueuePaused()) await queue.resumeQueue();
      await runQueue();
    });
  }
}

async function menuDownloadAll() {
  const provider = await activeProvider();
  const trail = crumbs("Download everything", provider);
  const keyword = (
    await menus.input("Only titles matching (Enter for all):", {
      title: trail,
      panel: {
        title: "Download everything",
        lines: [
          `Queues every episode of every title on ${c.bold(provider)}.`,
          c.dim("You see the size before anything downloads."),
        ],
      },
    })
  )?.trim();
  if (keyword === undefined) return; // Esc
  const { titles: found } = await scanSource(keyword);
  const titles = found.filter((t) => !notOnSource(t));
  const scope = `on ${provider}${keyword ? ` matching "${keyword}"` : ""}`;
  if (!titles.length) {
    out(`\n${c.yellow("■")} No titles ${scope}.`);
    await menus.waitKey();
    return;
  }
  const quality = await qualitySetting();
  const size = estimateSize(
    titles.map((t) => t.episodes),
    quality,
  );
  const panel = {
    title: "Download everything",
    lines: [
      c.bold(`${plural(titles.length, "title")} ${scope}`),
      `${c.yellow(`■ About ${size.text}`)} ${c.dim(`(${plural(size.episodes, "episode")} at ${quality}). Check your free disk space first.`)}`,
      c.dim("Episodes you already downloaded or queued are skipped."),
    ],
  };
  let cursor = 0;
  for (;;) {
    const items = [
      {
        label: "Show the titles",
        hint: "open one to download just that",
        icon: "≡",
        value: "list",
      },
      {
        label: "Download everything",
        hint: "sub",
        icon: "↓",
        color: "yellow",
        value: "sub",
      },
      {
        label: "Download everything",
        hint: "dub",
        icon: "↓",
        color: "yellow",
        value: "dub",
      },
      BACK,
    ];
    const choice = await menus.select({ title: trail, panel, items, cursor });
    if (choice === QUIT) return QUIT;
    if (choice === null) return;
    cursor = items.findIndex((i) => i.value === choice);
    if (choice === "list") {
      let at = 0;
      for (;;) {
        const pick = await menus.select({
          title: crumbs(trail, "Titles"),
          header: c.dim(`${plural(titles.length, "title")} ${scope}`),
          items: [
            ...titles.map((t, i) => ({
              label: t.title,
              hint: `${t.episodes || "?"} eps`,
              icon: "►",
              color: "pink",
              value: i,
            })),
            BACK,
          ],
          cursor: at,
        });
        if (pick === QUIT) return QUIT;
        if (pick === null) break;
        at = pick;
        const t = titles[pick];
        const source = t.provider && t.provider !== "mal" ? t.provider : "mal";
        try {
          const done = await menuTitle(
            { source, id: t.id },
            t.malid || t.MalID,
            crumbs(trail, "Titles"),
          );
          if (done === QUIT) return QUIT;
        } catch (err) {
          await showError(err);
        }
      }
      continue;
    }
    await runAndWait(crumbs(trail, "Downloading"), () =>
      queueTitles(titles, choice),
    );
    return;
  }
}

// ---- Settings: the download settings of the app's Anime page, saved the same way.

const NAMING = [
  { value: "plex_jellyfin", label: "Plex / Jellyfin Standard (Auto-padded)" },
  { value: "default", label: "Default / Compact (1Ep.mp4)" },
  { value: "series_s_ep", label: "Series S#EP# (One Piece S1EP1.mp4)" },
  { value: "episode_only", label: "Episode Only (Episode 01.mp4)" },
];
const QUALITIES = [
  { value: "1080p", label: "1080p (Full HD)" },
  { value: "720p", label: "720p (HD)" },
  { value: "480p", label: "480p (SD)" },
  { value: "360p", label: "360p (Data Saver)" },
];
const CONTAINERS = [
  { value: "mp4", label: "MP4 (.mp4)", hint: "plays everywhere (default)" },
  { value: "mkv", label: "Matroska (.mkv)", hint: "keeps styled subtitles" },
];
const ONOFF = [
  { value: true, label: "Enabled" },
  { value: false, label: "Disabled" },
];

const defaultFolder = () =>
  path.join(b("utils/DirectoryMaker").getDownloadsFolder(), "Anime");
const labelOf = (options, value) =>
  (options.find((o) => o.value === value) || {}).label || String(value ?? "");

async function pickOption(name, options, current) {
  const at = Math.max(
    0,
    options.findIndex((o) => o.value === current),
  );
  return menus.select({
    title: crumbs("Settings", name),
    header: c.bold(c.accent(name)),
    items: options
      .map((o) => ({
        label: o.label,
        hint: [o.hint, o.value === current && "current"]
          .filter(Boolean)
          .join(" · "),
        icon: o.value === current ? "●" : "○",
        color: o.value === current ? "green" : "dim",
        value: o,
      }))
      .concat(BACK),
    cursor: at,
  });
}

async function pickFolder(current) {
  const title = crumbs("Settings", "Download folder");
  const choice = await menus.select({
    title,
    panel: {
      title: "Download folder",
      lines: [
        `${c.bold(current || defaultFolder())}${current ? "" : c.dim("  (default)")}`,
      ],
    },
    items: [
      { label: "Type a folder", icon: "►", value: "type" },
      ...(current
        ? [
            {
              label: "Use the default",
              hint: defaultFolder(),
              icon: "←",
              value: "default",
            },
          ]
        : []),
      BACK,
    ],
  });
  if (choice === QUIT || choice === null) return choice;
  if (choice === "default") return { value: null };
  const typed = (
    await menus.input("Folder:", {
      title,
      panel: {
        title: "Download folder",
        lines: [
          c.dim(
            "A full path, e.g. D:\\Anime. It is created if it does not exist.",
          ),
        ],
      },
    })
  )
    ?.trim()
    .replace(/^["']|["']$/g, "");
  if (!typed) return null;
  if (!path.isAbsolute(typed)) {
    throw new Error(`"${typed}" is not a full path.`);
  }
  fs.mkdirSync(typed, { recursive: true });
  return { value: typed };
}

// ---- Sources: the app's Marketplace for anime extensions.

const OFFICIAL_OWNER = "TheYogMehta";
const ownerOf = (o) => String(o || OFFICIAL_OWNER).replace(/^@/, "");
const sourceKey = (owner, name) => `${ownerOf(owner)}/${name}`.toLowerCase();

// One entry per installed source: the app registers each under several keys
// (pahe, TheYogMehta/pahe, @TheYogMehta/pahe).
function installedSources() {
  const found = new Map();
  for (const p of Object.values(global.Anime_providers || {})) {
    if (!p?.name) continue;
    const owner = ownerOf(p.repoOwner);
    const key = sourceKey(owner, p.name);
    if (!found.has(key)) {
      found.set(key, {
        key,
        name: p.name,
        owner,
        version: p.version || "",
        official: owner.toLowerCase() === OFFICIAL_OWNER.toLowerCase(),
      });
    }
  }
  const list = [...found.values()];
  for (const s of list) {
    const sameName = list.filter(
      (o) => o.name.toLowerCase() === s.name.toLowerCase(),
    ).length;
    s.label = s.official && sameName === 1 ? s.name : `${s.name} @${s.owner}`;
    // The value the app's Marketplace saves when you pick a source.
    s.value = s.official ? s.name : `@${s.owner}/${s.name}`;
  }
  return list.sort((a, b) => a.label.localeCompare(b.label));
}

async function activeSourceKey() {
  try {
    const p = (await settings.providerFetch("Anime"))?.provider;
    return p?.name ? sourceKey(p.repoOwner, p.name) : null;
  } catch (_) {
    return null;
  }
}

async function extensionTask(task, item) {
  const reply = await api("/api/extensions", {
    args: [
      task,
      "Anime",
      item.name,
      ownerOf(item.repoOwner || item.owner),
      item.repoBaseUrl,
      item.MinAppVersion,
    ],
  });
  const res = reply?.result; // the route answers { ok, result: { type, message } }
  if (res?.type !== "success") {
    throw new Error(
      res?.message || reply?.error || `Could not ${task} ${item.name}.`,
    );
  }
  return res.message;
}

async function menuSource(market, key) {
  let cursor = 0;
  for (;;) {
    const local = installedSources().find((s) => s.key === key);
    const inUse = Boolean(local) && (await activeSourceKey()) === key;
    const name = (market || local).name;
    const owner = ownerOf(market?.repoOwner || local?.owner);
    const update =
      local && market && versionBelow(local.version, market.version);
    const lines = [
      c.dim(`by @${owner}`),
      ...wrapLines(
        market?.description,
        Math.min(100, termSize().columns - 3) - 4,
        3,
      ).map((l) => c.dim(l)),
      "",
      local
        ? `${c.green("● Installed")} v${local.version || "?"}${inUse ? `  ${c.chip(91, 60, 170)(" in use ")}` : ""}${update ? `  ${c.yellow(`v${market.version} available`)}` : ""}`
        : `${c.dim("○ Not installed")}${market?.version ? c.dim(`  v${market.version}`) : ""}`,
      ...(market ? [] : [c.dim("Not in your extension repositories.")]),
    ];
    const items = [];
    if (!local) {
      items.push({ label: "Install", icon: "↓", color: "green", value: "add" });
    }
    if (local && !inUse) {
      items.push({
        label: "Use as anime source",
        icon: "►",
        color: "pink",
        value: "use",
      });
    }
    if (local && market) {
      items.push(
        update
          ? {
              label: `Update to v${market.version}`,
              icon: "↓",
              color: "yellow",
              value: "add",
            }
          : { label: "Reinstall", icon: "↓", color: "dim", value: "add" },
      );
    }
    if (local) {
      items.push({ label: "Remove", icon: "×", color: "red", value: "remove" });
    }
    items.push(BACK);
    const choice = await menus.select({
      title: crumbs("Settings", "Sources", name),
      panel: { title: name, lines },
      items,
      cursor,
    });
    if (choice === QUIT) return QUIT;
    if (choice === null) return;
    cursor = 0;
    try {
      if (choice === "use") {
        await settings.settingupdate({ Animeprovider: local.value });
        continue;
      }
      if (choice === "remove") {
        const sure = await menus.select({
          title: crumbs("Settings", "Sources", name, "Remove"),
          panel: {
            title: `Remove ${name}?`,
            lines: [
              inUse
                ? c.yellow(
                    "It is your anime source now; StrawVerse picks another one.",
                  )
                : c.dim("You can install it again later."),
            ],
          },
          items: [
            { label: `Remove ${name}`, icon: "×", color: "red", value: "yes" },
            { label: "Cancel", icon: "«", color: "dim", value: null },
          ],
          cursor: 1,
        });
        if (sure === QUIT) return QUIT;
        if (sure !== "yes") continue;
      }
      menus.screen(crumbs("Settings", "Sources", name));
      status(
        `${c.pink("►")} ${choice === "remove" ? "Removing" : "Installing"} ${name}...`,
      );
      const message = await extensionTask(choice, market || local);
      clearStatus();
      out(`${c.green("●")} ${message}`);
      await menus.waitKey();
      if (choice === "remove" && !market) return; // nothing left to show
    } catch (err) {
      await showError(err);
    }
  }
}

async function menuSources() {
  let lastKey = null; // the cursor stays on the same source when the list re-sorts
  for (;;) {
    menus.screen(crumbs("Settings", "Sources"));
    status(`${c.pink("►")} Loading your extension repositories...`);
    const market = await settings
      .fetchAggregatedMarketplace("Anime")
      .catch(() => ({ items: [], repos: [] }));
    clearStatus();
    const installed = installedSources();
    const active = await activeSourceKey();
    const byKey = new Map(installed.map((s) => [s.key, s]));
    const entries = (market.items || []).map((m) => ({
      market: m,
      key: sourceKey(m.repoOwner, m.name),
    }));
    const listed = new Set(entries.map((e) => e.key));
    for (const s of installed) {
      if (!listed.has(s.key)) entries.push({ market: null, key: s.key });
    }
    // Installed first, then by name.
    entries.sort(
      (a, b) =>
        Number(byKey.has(b.key)) - Number(byKey.has(a.key)) ||
        a.key.localeCompare(b.key),
    );
    const items = entries.map((e, i) => {
      const local = byKey.get(e.key);
      const m = e.market;
      const name = (m || local).name;
      const owner = ownerOf(m?.repoOwner || local?.owner);
      const update = local && m && versionBelow(local.version, m.version);
      return {
        label:
          owner.toLowerCase() === OFFICIAL_OWNER.toLowerCase()
            ? name
            : `${name} @${owner}`,
        hint: [
          local ? `v${local.version || "?"}` : m?.version && `v${m.version}`,
          e.key === active && "in use",
          update && `update to v${m.version}`,
          !local && "not installed",
        ]
          .filter(Boolean)
          .join(" · "),
        hintColor: update ? "yellow" : e.key === active ? "green" : "dim",
        icon: local ? "●" : "○",
        color: local ? "green" : "dim",
        value: i,
      };
    });
    items.push(BACK);
    const repos = market.repos || [];
    const lines = [
      `${c.bold(String(installed.length))} installed · ${(market.items || []).length} available from ${repos.length} ${repos.length === 1 ? "repository" : "repositories"}`,
      repos.length && !(market.items || []).length
        ? c.yellow(
            "Could not load the repositories (offline?). Installed sources are still listed.",
          )
        : c.dim("The same list as the app's Marketplace. Enter for options."),
    ];
    const choice = await menus.select({
      title: crumbs("Settings", "Sources"),
      panel: { title: "Anime sources", lines },
      items,
      cursor: Math.max(
        0,
        entries.findIndex((e) => e.key === lastKey),
      ),
    });
    if (choice === QUIT) return QUIT;
    if (choice === null) return;
    lastKey = entries[choice].key;
    if (
      (await menuSource(entries[choice].market, entries[choice].key)) === QUIT
    ) {
      return QUIT;
    }
  }
}

async function menuSettings() {
  let cursor = 0;
  for (;;) {
    const s = await settings.settingfetch();
    const sources = installedSources();
    const activeKey = await activeSourceKey();
    const active = sources.find((x) => x.key === activeKey);
    const rows = [
      {
        key: "Animeprovider",
        label: "Anime source",
        hint: active?.label || "none",
        pick: () =>
          pickOption(
            "Anime source",
            sources.map((x) => ({
              value: x.value,
              label: x.label,
              hint: x.version && `v${x.version}`,
            })),
            active?.value,
          ),
      },
      {
        label: "Get more sources",
        hint: "install, update or remove extensions",
        pick: menuSources,
      },
      {
        key: "quality",
        label: "Preferred quality",
        hint: labelOf(QUALITIES, s.quality || "1080p"),
        pick: () =>
          pickOption("Preferred quality", QUALITIES, s.quality || "1080p"),
      },
      {
        key: "CustomDownloadLocationAnime",
        label: "Download folder",
        hint: s.CustomDownloadLocationAnime || `${defaultFolder()} (default)`,
        pick: () => pickFolder(s.CustomDownloadLocationAnime),
      },
      {
        key: "animeNamingScheme",
        label: "File naming",
        hint: labelOf(NAMING, s.animeNamingScheme || "default"),
        pick: () =>
          pickOption("File naming", NAMING, s.animeNamingScheme || "default"),
      },
      {
        key: "downloadContainer",
        label: "Download container",
        hint: labelOf(
          CONTAINERS,
          s.downloadContainer === "mkv" ? "mkv" : "mp4",
        ),
        pick: () =>
          pickOption(
            "Download container",
            CONTAINERS,
            s.downloadContainer === "mkv" ? "mkv" : "mp4",
          ),
      },
    ];
    // Only in builds that have the app's opt-in Download All setting.
    if (Object.prototype.hasOwnProperty.call(s, "enableDownloadAll")) {
      rows.push({
        key: "enableDownloadAll",
        label: "Download everything",
        hint: s.enableDownloadAll === true ? "Enabled" : "Disabled",
        pick: () =>
          pickOption(
            "Download everything",
            ONOFF,
            s.enableDownloadAll === true,
          ),
      });
    }
    const items = [
      ...rows.map((r, i) => ({
        label: r.label.padEnd(20),
        hint: r.hint,
        hintColor: "accent",
        icon: "•",
        value: i,
      })),
      BACK,
    ];
    const choice = await menus.select({
      title: "Settings",
      panel: {
        title: "Settings",
        lines: [c.dim("Shared with the app. Changes are saved right away.")],
      },
      items,
      cursor,
    });
    if (choice === QUIT) return QUIT;
    if (choice === null) return;
    cursor = choice;
    try {
      const picked = await rows[choice].pick();
      if (picked === QUIT) return QUIT;
      if (picked && rows[choice].key) {
        await settings.settingupdate({ [rows[choice].key]: picked.value });
      }
    } catch (err) {
      await showError(err);
    }
  }
}

async function runMenus() {
  inMenus = true;
  let last = "search"; // the cursor stays on the last choice, even when the list changes
  for (;;) {
    const { rows } = await readQueue();
    const s = await settings.settingfetch();
    const provider = await activeProvider().catch(() => "no source");
    const items = [
      {
        label: "Search anime",
        hint: "find a title and download it",
        icon: "»",
        color: "pink",
        value: "search",
      },
      {
        label: "Download queue",
        hint: rows.length ? `${rows.length} waiting` : "empty",
        hintColor: rows.length ? "green" : "dim",
        icon: "≡",
        color: "green",
        value: "queue",
      },
    ];
    if (s.enableDownloadAll === true) {
      items.push({
        label: "Download everything",
        hint: `every title on ${provider}`,
        icon: "↓",
        color: "yellow",
        value: "all",
      });
    }
    items.push(
      {
        label: "Settings",
        hint: "source, quality, folder, naming",
        icon: "☼",
        value: "settings",
      },
      { label: "Quit", icon: "×", color: "dim", value: QUIT },
    );
    const { columns, rows: height } = termSize();
    const art =
      height >= 22
        ? logo(c, columns)
        : height >= 17 && columns >= 56
          ? logo(c, 60)
          : null;
    const where = [
      `${chips(provider, opts.quality || s.quality || "1080p")}  ${c.dim(s.CustomDownloadLocationAnime || defaultFolder())}`,
    ];
    const tagline = c.dim("Anime downloads from your terminal");
    const choice = await menus.select({
      ...(art
        ? { banner: [...art, "", tagline, "", ...where] }
        : { title: "", header: [tagline, ...where] }),
      items,
      cursor: Math.max(
        0,
        items.findIndex((i) => i.value === last),
      ),
    });
    if (choice === QUIT || choice === null) break;
    last = choice;
    try {
      const action = {
        search: menuSearch,
        queue: menuQueue,
        all: menuDownloadAll,
        settings: menuSettings,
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
    process.stderr.write(`${c.red("Error:")} ${err.message}\n`);
    code = 1;
  }
  finish(code ?? 0);
});
