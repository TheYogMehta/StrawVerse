// The user's own app icon (Settings > Theme): saved once as a PNG (and an .ico on Windows),
// then used for the window, tray, notifications, the macOS Dock, Windows shortcuts and the
// Linux menu icon. The icon inside the app file itself can't change without breaking updates.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { app, nativeImage, shell } = require("electron");

const DEFAULT_PNG = path.join(__dirname, "assets", "luffy.png");
const DEFAULT_ICO = path.join(__dirname, "assets", "luffy.ico");
const MAX_BYTES = 10 * 1024 * 1024;
const ICO_SIZES = [256, 64, 48, 32, 16];
const LINUX_SIZES = [16, 32, 48, 64, 128, 256];

let dataDir = null;
const customPng = () => path.join(dataDir, "custom-icon.png");
const customIco = () => path.join(dataDir, "custom-icon.ico");
const hasCustom = () => Boolean(dataDir) && fs.existsSync(customPng());

const pngPath = () => (hasCustom() ? customPng() : DEFAULT_PNG);
// .ico on Windows: it carries sharp small sizes for the title bar and taskbar.
function iconPath() {
  if (process.platform !== "win32") return pngPath();
  return hasCustom() ? customIco() : DEFAULT_ICO;
}

function trayImage() {
  const img = nativeImage.createFromPath(iconPath());
  if (process.platform === "win32") return img;
  return img.resize({ height: process.platform === "darwin" ? 16 : 22 });
}

// An .ico file holding PNG images (supported since Windows Vista).
function buildIco(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(pngs.length, 4);
  const entries = Buffer.alloc(16 * pngs.length);
  let offset = header.length + entries.length;
  pngs.forEach(({ size, data }, i) => {
    const at = i * 16;
    entries.writeUInt8(size >= 256 ? 0 : size, at); // 0 means 256
    entries.writeUInt8(size >= 256 ? 0 : size, at + 1);
    entries.writeUInt16LE(1, at + 4); // color planes
    entries.writeUInt16LE(32, at + 6); // bits per pixel
    entries.writeUInt32LE(data.length, at + 8);
    entries.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, entries, ...pngs.map((p) => p.data)]);
}

// Windows shortcuts (Start menu, desktop, pinned to the taskbar) that start this app.
function windowsShortcutDirs() {
  const appData = process.env.APPDATA || "";
  const programData = process.env.ProgramData || "C:\\ProgramData";
  return [
    path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs"),
    path.join(programData, "Microsoft", "Windows", "Start Menu", "Programs"),
    app.getPath("desktop"),
    path.join(process.env.PUBLIC || "C:\\Users\\Public", "Desktop"),
    path.join(
      appData,
      "Microsoft",
      "Internet Explorer",
      "Quick Launch",
      "User Pinned",
      "TaskBar",
    ),
  ];
}

function updateWindowsShortcuts(
  dirs = windowsShortcutDirs(),
  target = process.execPath,
) {
  const icon = hasCustom() ? customIco() : target;
  const same = (a, b) =>
    path.resolve(a || "").toLowerCase() === path.resolve(b || "").toLowerCase();
  let changed = 0;
  for (const dir of dirs) {
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch (_) {
      continue;
    }
    for (const name of names) {
      if (!name.toLowerCase().endsWith(".lnk")) continue;
      const file = path.join(dir, name);
      try {
        const link = shell.readShortcutLink(file);
        if (!same(link.target, target)) continue;
        if (same(link.icon || target, icon) && (link.iconIndex || 0) === 0)
          continue;
        if (shell.writeShortcutLink(file, "update", { icon, iconIndex: 0 }))
          changed++;
      } catch (_) {
        // e.g. an all-users shortcut without admin rights: leave it
      }
    }
  }
  // Explorer caches shortcut icons; this refreshes them.
  if (changed) execFile("ie4uinit.exe", ["-show"], () => {});
  return changed;
}

// Linux menus look in ~/.local/share/icons first, so this overrides the installed icon.
function updateLinuxIcon() {
  const source = nativeImage.createFromPath(pngPath());
  if (source.isEmpty()) return;
  for (const size of LINUX_SIZES) {
    const dir = path.join(
      os.homedir(),
      ".local/share/icons/hicolor",
      `${size}x${size}`,
      "apps",
    );
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, "strawverse.png"),
        source.resize({ width: size, height: size, quality: "best" }).toPNG(),
      );
    } catch (_) {}
  }
}

function applyEverywhere({ win, tray } = {}) {
  if (win && !win.isDestroyed())
    win.setIcon(nativeImage.createFromPath(iconPath()));
  if (tray && !tray.isDestroyed()) tray.setImage(trayImage());
  if (process.platform === "darwin" && app.dock) app.dock.setIcon(pngPath());
  if (process.platform === "win32") updateWindowsShortcuts();
  if (process.platform === "linux") updateLinuxIcon();
}

// At start: only touch the system when the user has their own icon (updates recreate shortcuts).
function init(userDataDir) {
  dataDir = userDataDir;
  if (!hasCustom()) return;
  try {
    if (process.platform === "darwin" && app.dock) app.dock.setIcon(pngPath());
    if (process.platform === "win32") updateWindowsShortcuts();
  } catch (_) {}
}

// dataUrl comes from the interface: check it is a real image before using it.
function saveCustom(dataUrl) {
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(
    String(dataUrl || ""),
  );
  if (!match) throw new Error("Choose a PNG or JPEG image.");
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length > MAX_BYTES)
    throw new Error("That image is too large (10 MB at most).");
  const img = nativeImage.createFromBuffer(bytes);
  if (img.isEmpty()) throw new Error("Could not read that image.");
  const { width, height } = img.getSize();
  const side = Math.min(width, height);
  const square = img
    .crop({
      x: Math.floor((width - side) / 2),
      y: Math.floor((height - side) / 2),
      width: side,
      height: side,
    })
    .resize({ width: 256, height: 256, quality: "best" });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(
    customIco(),
    buildIco(
      ICO_SIZES.map((size) => ({
        size,
        data: square
          .resize({ width: size, height: size, quality: "best" })
          .toPNG(),
      })),
    ),
  );
  fs.writeFileSync(customPng(), square.toPNG());
}

function removeCustom() {
  fs.rmSync(customPng(), { force: true });
  fs.rmSync(customIco(), { force: true });
}

const customDataUrl = () =>
  hasCustom()
    ? `data:image/png;base64,${fs.readFileSync(customPng()).toString("base64")}`
    : null;

module.exports = {
  init,
  iconPath,
  pngPath,
  trayImage,
  applyEverywhere,
  saveCustom,
  removeCustom,
  customDataUrl,
  buildIco,
  updateWindowsShortcuts,
};
