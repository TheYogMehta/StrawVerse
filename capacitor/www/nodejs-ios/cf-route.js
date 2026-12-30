// iOS only (main.js): which backend requests go through the app, and when a Cloudflare check is not asked again.
// Cloudflare ties a passed check to more than its cookie and user agent (the TLS/HTTP fingerprint of the client),
// so Node's own requests stay challenged after the check passed in the verification sheet. Requests to those hosts
// go through the app instead (CloudflareBypass.nativeRequest: Apple's network stack with the sheet's cookies).

// Hosts behind Cloudflare whatever the check: a label of the host, so i.animepahe.ru counts and kwikcdn.x doesn't
const PROTECTED = ["animepahe", "kwik"];
const NAMES = { animepahe: "AnimePahe", kwik: "Kwik" };

function hostOf(url) {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== "http:" && protocol !== "https:") return "";
    return hostname.toLowerCase().replace(/^www\./, "");
  } catch (_) {
    return "";
  }
}

function cookieHeader(headers) {
  if (!headers) return "";
  if (typeof headers.get === "function") return String(headers.get("cookie") || "");
  const key = Object.keys(headers).find((k) => k.toLowerCase() === "cookie");
  return key ? String(headers[key] || "") : "";
}

/**
 * { route, reason }: route "native" (through the app) or "node" (Node's own HTTP), with why for "node"; null off
 * iOS, where the platform's adapter decides as before. A host takes the app when it is a protected one, or when its
 * check passed in the sheet: the request then carries that host's saved cf_clearance (proxyHeaders adds it).
 * Streams, direct requests, background downloads and a time with no page on the SSE bridge stay on Node.
 */
function iosDecision(config, { bridgeAttached, background }) {
  if (process.platform !== "ios") return null;
  const node = (reason) => ({ route: "node", reason });
  if (config.responseType === "stream") return node("stream");
  if (config.strawverseDirectHttp === true) return node("direct");
  if (background) return node("background");
  if (!bridgeAttached) return node("no page");
  const host = hostOf(config.url);
  if (host && (host.split(".").some((label) => PROTECTED.includes(label)) || carriesClearance(config)))
    return { route: "native", reason: null };
  return node("other host");
}

/** iosDecision's route alone */
function iosRoute(config, context) {
  return iosDecision(config, context)?.route ?? null;
}

function carriesClearance(config) {
  return /(^|;)\s*cf_clearance=/.test(cookieHeader(config.headers));
}

// The site's name in app.log: a protected provider's (NAMES), "other site" for another host carrying a cf_clearance,
// null for a request not logged. Never the host itself.
function logLabel(config) {
  const name = hostOf(config.url).split(".").find((label) => NAMES[label]);
  if (name) return NAMES[name];
  return carriesClearance(config) ? "other site" : null;
}

/** app.log line for iosDecision's answer (iOS diagnostics: label, route, reason, a boolean), null when not logged */
function routeLine(config, decision) {
  const label = decision && logLabel(config);
  if (!label) return null;
  const why = decision.reason ? ` (${decision.reason})` : "";
  return `[ios] cf route: ${label} ${decision.route}${why}, clearance sent: ${carriesClearance(config)}`;
}

/**
 * app.log line for the app's answer to a native request: its status, `challenge` (the interceptor's check), whether
 * it had a cf-mitigated header, the HTTP protocol the app used, whether Node's request carried a cf_clearance,
 * whether the one the app sent was the sheet's, and how the app sent it (`via`: the hidden browser page or
 * URLSession; then `browser`: why not the browser page). Only numbers, booleans, a checked protocol name and fixed
 * words.
 */
const SKIPPED = /^(none|not http\(s\)|cross-origin referer|no clearance|failed \([\w.]{1,40} -?\d{1,6}\))$/;
function answerLine(config, { status, headers, protocol, clearanceFromSheet, via, browser }, challenge) {
  const label = logLabel(config);
  if (!label) return null;
  const name = typeof protocol === "string" && /^[a-z0-9./-]{1,12}$/i.test(protocol) ? protocol : "unknown";
  return (
    `[ios] cf answer: ${label} ${Number.isInteger(status) ? status : 0}, challenge: ${challenge === true}, ` +
    `cf-mitigated: ${Object.keys(headers || {}).some((k) => k.toLowerCase() === "cf-mitigated")}, protocol: ${name}, ` +
    `clearance sent: ${carriesClearance(config)}, clearance from sheet: ${clearanceFromSheet === true}, ` +
    `via: ${via === "browser" || via === "session" ? via : "unknown"}` +
    (via === "session" ? `, browser: ${typeof browser === "string" && SKIPPED.test(browser) ? browser : "unknown"}` : "")
  );
}

/**
 * Per domain, when its check last passed in the sheet and the cf_clearance it set. Within `windowMs` of that, a
 * challenged request gets no new sheet, which would only pass and close again: one sent before it had that
 * clearance (in flight while the sheet was open) is retried once with it; one sent with it, or already retried,
 * fails with a clear error.
 */
function createVerificationGuard({ windowMs = 60_000, now = Date.now } = {}) {
  const passes = new Map();
  const notified = new Set();
  const recent = (domain) => {
    const pass = passes.get(domain);
    return pass && now() - pass.at < windowMs ? pass : null;
  };
  return {
    passed(domain, clearance) {
      passes.set(domain, { at: now(), clearance });
      notified.delete(domain);
    },
    recentlyPassed: (domain) => !!recent(domain),
    /**
     * For a challenged request: "sheet" (ask for the check), "retry" (once, with the new clearance) or the error to
     * fail with. `notify` is set on the first error per check.
     */
    decide(domain, { retried = false, cookie = "" } = {}) {
      const pass = recent(domain);
      if (!pass) return "sheet";
      const carried = String(cookie)
        .split(";")
        .some((part) => part.trim() === `cf_clearance=${pass.clearance}`);
      if (!retried && !carried) return "retry";
      const label = domain.split(".").find((l) => NAMES[l]);
      const error = new Error(
        `${label ? NAMES[label] : domain} is still blocked after verification. Try again in a minute.`,
      );
      error.code = "CF_STILL_BLOCKED";
      error.notify = !notified.has(domain);
      notified.add(domain);
      return error;
    },
  };
}

/**
 * After the native path failed: the site's answer through the app stands; a request the app could not make
 * (no answer) goes out from Node, and Node's answer or error, with its response, is what the caller sees.
 */
async function afterNativeFailure(nativeError, sendFromNode) {
  if (nativeError.response) throw nativeError;
  return sendFromNode();
}

module.exports = {
  iosRoute,
  iosDecision,
  routeLine,
  answerLine,
  createVerificationGuard,
  afterNativeFailure,
  cookieHeader,
};
