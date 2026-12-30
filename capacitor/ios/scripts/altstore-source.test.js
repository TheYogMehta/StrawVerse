const test = require("node:test");
const assert = require("node:assert");
const { buildSource, missingFields } = require("./altstore-source.js");

// The Info.plist of a Release build, as `plutil -convert json` gives it
const ipaInfo = {
  CFBundleIdentifier: "app.strawverse.ios",
  CFBundleShortVersionString: "13.2.0",
  CFBundleVersion: "42",
  MinimumOSVersion: "15.0",
  NSCameraUsageDescription: "Scan a sync QR code",
  NSMicrophoneUsageDescription: "Talk in Watch Together",
  UIFileSharingEnabled: true,
};
const input = {
  ipaInfo,
  sizeBytes: 123456789,
  downloadURL: "https://github.com/TheYogMehta/StrawVerse/releases/download/ios-v13.2.0/StrawVerse-13.2.0.ipa",
  dateISO: "2026-12-28T12:00:00Z",
};

test("every required AltStore field is present", () => {
  const source = buildSource(input);
  assert.deepStrictEqual(missingFields(source), []);
  for (const key of ["name", "identifier", "apps"]) assert.ok(source[key], key);
  const app = source.apps[0];
  for (const key of ["name", "bundleIdentifier", "developerName", "localizedDescription", "iconURL", "versions", "appPermissions"]) {
    assert.ok(app[key] !== undefined && app[key] !== "", key);
  }
  for (const key of ["version", "buildVersion", "date", "downloadURL", "size"]) {
    assert.ok(app.versions[0][key] !== undefined && app.versions[0][key] !== "", key);
  }
});

test("bundle id, version and build equal the Info.plist values", () => {
  const app = buildSource(input).apps[0];
  assert.strictEqual(app.bundleIdentifier, ipaInfo.CFBundleIdentifier);
  assert.strictEqual(app.versions[0].version, ipaInfo.CFBundleShortVersionString);
  assert.strictEqual(app.versions[0].buildVersion, ipaInfo.CFBundleVersion);
  assert.strictEqual(app.versions[0].minOSVersion, ipaInfo.MinimumOSVersion);
});

test("size is the IPA's bytes, date and downloadURL are passed through", () => {
  const version = buildSource(input).apps[0].versions[0];
  assert.strictEqual(version.size, 123456789);
  assert.strictEqual(version.date, input.dateISO);
  assert.strictEqual(version.downloadURL, input.downloadURL);
});

test("versions[0] is the latest (the only) version", () => {
  const app = buildSource(input).apps[0];
  assert.strictEqual(app.versions.length, 1);
  assert.strictEqual(app.versions[0].version, "13.2.0");
});

test("privacy holds exactly the IPA's *UsageDescription keys", () => {
  const { appPermissions } = buildSource(input).apps[0];
  assert.deepStrictEqual(appPermissions.privacy, {
    NSCameraUsageDescription: "Scan a sync QR code",
    NSMicrophoneUsageDescription: "Talk in Watch Together",
  });
  assert.deepStrictEqual(appPermissions.entitlements, []);
  assert.deepStrictEqual(buildSource({ ...input, ipaInfo: { ...ipaInfo, NSCameraUsageDescription: undefined, NSMicrophoneUsageDescription: undefined } }).apps[0].appPermissions.privacy, {});
});

test("missingFields names what is absent", () => {
  const source = buildSource(input);
  delete source.apps[0].versions[0].size;
  source.apps[0].bundleIdentifier = "";
  assert.deepStrictEqual(missingFields(source), ["apps[0].bundleIdentifier", "apps[0].versions[0].size"]);
});

test("an Info.plist without a bundle id or version is refused", () => {
  assert.throws(() => buildSource({ ...input, ipaInfo: { ...ipaInfo, CFBundleShortVersionString: undefined } }), /CFBundleShortVersionString/);
  assert.throws(() => buildSource({ ...input, sizeBytes: 0 }), /size/);
});
