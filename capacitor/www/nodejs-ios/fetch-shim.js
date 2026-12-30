// iOS stand-in for Node's built-in fetch. nodejs-mobile on iOS runs without WebAssembly, and
// Node's fetch (undici) needs it, so main.js installs this on iOS when WebAssembly is missing.
// Covers what the backend uses: method, headers, body, redirect, signal; the whole body is buffered.
// Logs nothing: URLs, headers and bodies can carry tokens.
const http = require("http");
const https = require("https");
const zlib = require("zlib");

const MAX_REDIRECTS = 10;
// undici gives up after 300 s without headers or body data; same here for a quiet socket.
const DEFAULT_TIMEOUT_MS = 300_000;

function abortError() {
  return typeof DOMException === "function"
    ? new DOMException("This operation was aborted", "AbortError")
    : Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
}

function fetchFailed(cause) {
  return Object.assign(new TypeError("fetch failed"), { cause });
}

// Plain object, [key, value] pairs or anything Headers-like → lower-case plain object.
function toHeaderObject(headers) {
  const out = {};
  if (!headers) return out;
  const add = (value, key) => (out[String(key).toLowerCase()] = String(value));
  if (Array.isArray(headers)) headers.forEach(([key, value]) => add(value, key));
  else if (typeof headers.forEach === "function") headers.forEach(add);
  else Object.entries(headers).forEach(([key, value]) => add(value, key));
  return out;
}

function toBody(body, headers) {
  if (body == null) return null;
  if (body instanceof URLSearchParams) {
    headers["content-type"] ??= "application/x-www-form-urlencoded;charset=UTF-8";
    return Buffer.from(body.toString());
  }
  if (typeof body === "string") {
    headers["content-type"] ??= "text/plain;charset=UTF-8";
    return Buffer.from(body);
  }
  if (Buffer.isBuffer(body)) return body;
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  return Buffer.from(String(body));
}

function makeHeaders(raw) {
  const value = (v) => (Array.isArray(v) ? v.join(", ") : v);
  const entries = () => Object.entries(raw).map(([k, v]) => [k, value(v)])[Symbol.iterator]();
  return {
    get: (name) => (raw[String(name).toLowerCase()] === undefined ? null : value(raw[String(name).toLowerCase()])),
    has: (name) => raw[String(name).toLowerCase()] !== undefined,
    forEach: (callback) => Object.entries(raw).forEach(([k, v]) => callback(value(v), k)),
    entries,
    [Symbol.iterator]: entries,
  };
}

function decode(buffer, encoding) {
  // HEAD, 204 and 304 answers can name an encoding yet carry no bytes; undici gives an empty body.
  if (buffer.length === 0) return buffer;
  switch (String(encoding || "").toLowerCase()) {
    case "gzip":
    case "x-gzip":
      return zlib.gunzipSync(buffer);
    case "deflate":
      return zlib.inflateSync(buffer);
    case "br":
      return zlib.brotliDecompressSync(buffer);
    default:
      return buffer;
  }
}

// One HTTP exchange, no redirects. Resolves { res, buffer }.
function exchange(url, method, headers, body, signal, timeoutMs) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === "https:" ? https : url.protocol === "http:" ? http : null;
    if (!lib) return reject(fetchFailed(new Error(`unsupported protocol ${url.protocol}`)));
    if (signal?.aborted) return reject(abortError());

    const sendHeaders = { ...headers };
    if (body) sendHeaders["content-length"] = String(body.length);
    const req = lib.request(url, { method, headers: sendHeaders });
    req.setTimeout(timeoutMs, () =>
      req.destroy(Object.assign(new Error("request timed out"), { code: "ETIMEDOUT" })),
    );
    const onAbort = () => {
      req.destroy();
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const done = () => signal?.removeEventListener("abort", onAbort);

    req.on("error", (err) => {
      done();
      reject(fetchFailed(err));
    });
    req.on("response", (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("error", (err) => {
        done();
        reject(fetchFailed(err));
      });
      res.on("end", () => {
        done();
        try {
          resolve({ res, buffer: decode(Buffer.concat(chunks), res.headers["content-encoding"]) });
        } catch (err) {
          reject(fetchFailed(err));
        }
      });
    });
    req.end(body || undefined);
  });
}

async function fetch(input, init = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  let url;
  try {
    url = new URL(String(input?.url ?? input));
  } catch (_) {
    throw new TypeError("Invalid URL");
  }
  let method = String(init.method || "GET").toUpperCase();
  const headers = toHeaderObject(init.headers);
  let body = toBody(init.body, headers);
  const redirect = init.redirect || "follow";

  for (let redirects = 0; ; redirects++) {
    const { res, buffer } = await exchange(url, method, headers, body, init.signal, timeoutMs);
    const status = res.statusCode;
    const location = res.headers.location;
    if (redirect !== "manual" && [301, 302, 303, 307, 308].includes(status) && location) {
      if (redirect === "error") throw new TypeError("fetch failed: redirect mode is error");
      if (redirects >= MAX_REDIRECTS) throw new TypeError("fetch failed: too many redirects");
      const next = new URL(location, url);
      if (status === 303 ? method !== "HEAD" : (status === 301 || status === 302) && method === "POST") {
        method = "GET";
        body = null;
        delete headers["content-type"];
      }
      if (next.origin !== url.origin) {
        delete headers.authorization;
        delete headers.cookie;
        delete headers["proxy-authorization"];
        delete headers.host;
      }
      url = next;
      continue;
    }
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: res.statusMessage || "",
      headers: makeHeaders(res.headers),
      url: url.href,
      redirected: redirects > 0,
      text: async () => buffer.toString("utf8"),
      json: async () => JSON.parse(buffer.toString("utf8")),
      arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length),
    };
  }
}

function installFetch(target, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  target.fetch = (input, init) => fetch(input, init, timeoutMs);
}

module.exports = { installFetch };
