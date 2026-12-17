const fs = require("fs");
const path = require("path");

/**
 * Remove cross-platform ffmpeg and mpv binaries from app.asar.unpacked
 * so each desktop installer only ships binaries for its target OS.
 */
exports.default = async function afterPack(context) {
  const platform = context.electronPlatformName; // "linux" | "win32" | "darwin"
  const resourcesDir =
    platform === "darwin"
      ? path.join(
          context.appOutDir,
          `${context.packager.appInfo.productFilename}.app`,
          "Contents",
          "Resources",
        )
      : path.join(context.appOutDir, "resources");

  const unpackedDir = path.join(resourcesDir, "app.asar.unpacked");
  const allPlatforms = ["win32", "linux", "darwin"];
  const otherPlatforms = allPlatforms.filter((p) => p !== platform);

  for (const tool of ["ffmpeg", "mpv"]) {
    for (const other of otherPlatforms) {
      const targetDir = path.join(unpackedDir, tool, other);
      if (fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
        console.log(
          `[afterPack] Removed ${tool}/${other} from ${platform} build`,
        );
      }
    }
  }
};
