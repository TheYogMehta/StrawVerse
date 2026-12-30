// Writes the AltStore / SideStore source for a release IPA (https://faq.altstore.io/developers/make-a-source).
// Usage: node altstore-source.js <Info.plist as JSON> <ipa> <downloadURL>   (prints the source JSON)
const fs = require("fs");

const REPO = "https://github.com/TheYogMehta/StrawVerse";
const ICON_URL = "https://raw.githubusercontent.com/TheYogMehta/StrawVerse/main/capacitor/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512%402x.png";

const REQUIRED = {
  source: ["name", "identifier", "apps"],
  app: ["name", "bundleIdentifier", "developerName", "localizedDescription", "iconURL", "versions", "appPermissions"],
  version: ["version", "buildVersion", "date", "downloadURL", "size"],
};

function buildSource({ ipaInfo, sizeBytes, downloadURL, dateISO }) {
  for (const key of ["CFBundleIdentifier", "CFBundleShortVersionString", "CFBundleVersion"]) {
    if (!ipaInfo[key]) throw new Error(`Info.plist has no ${key}`);
  }
  if (!(sizeBytes > 0)) throw new Error("the IPA's size must be a positive number of bytes");
  // AltStore checks these against the IPA, so they come from its Info.plist
  const privacy = Object.fromEntries(Object.entries(ipaInfo).filter(([key, value]) => key.endsWith("UsageDescription") && value));
  return {
    name: "StrawVerse",
    identifier: "app.strawverse.ios.source",
    subtitle: "Anime & manga downloader (iOS beta)",
    website: REPO,
    iconURL: ICON_URL,
    apps: [
      {
        name: "StrawVerse",
        bundleIdentifier: ipaInfo.CFBundleIdentifier,
        developerName: "TheYogMehta, iOS port by AmarilloNL",
        subtitle: "Anime & manga downloader",
        localizedDescription:
          "A fast, open-source anime and manga downloader with batch downloads, subtitles, multiple sources and quality selection. Beta: not tested on every device.",
        iconURL: ICON_URL,
        versions: [
          {
            version: ipaInfo.CFBundleShortVersionString,
            buildVersion: ipaInfo.CFBundleVersion,
            date: dateISO,
            downloadURL,
            size: sizeBytes,
            ...(ipaInfo.MinimumOSVersion && { minOSVersion: ipaInfo.MinimumOSVersion }),
          },
        ],
        appPermissions: { entitlements: [], privacy },
      },
    ],
    news: [],
  };
}

function missingFields(source) {
  const empty = (value) => value === undefined || value === null || value === "";
  const missing = REQUIRED.source.filter((key) => empty(source[key]));
  (source.apps || []).forEach((app, i) => {
    missing.push(...REQUIRED.app.filter((key) => empty(app[key])).map((key) => `apps[${i}].${key}`));
    (app.versions || []).forEach((version, j) => {
      missing.push(...REQUIRED.version.filter((key) => empty(version[key])).map((key) => `apps[${i}].versions[${j}].${key}`));
    });
  });
  return missing;
}

if (require.main === module) {
  const [infoJson, ipa, downloadURL] = process.argv.slice(2);
  if (!infoJson || !ipa || !downloadURL) {
    console.error("usage: node altstore-source.js <Info.plist as JSON> <ipa> <downloadURL>");
    process.exit(2);
  }
  const source = buildSource({
    ipaInfo: JSON.parse(fs.readFileSync(infoJson, "utf8")),
    sizeBytes: fs.statSync(ipa).size,
    downloadURL,
    dateISO: new Date().toISOString(),
  });
  const missing = missingFields(source);
  if (missing.length) {
    console.error(`missing AltStore fields: ${missing.join(", ")}`);
    process.exit(1);
  }
  process.stdout.write(JSON.stringify(source, null, 2) + "\n");
}

module.exports = { buildSource, missingFields };
