// Logic for the mfa-data Worker, kept free of Workers-only imports so
// tests/worker.test.mjs can run it under Node. index.js wires it up; gate.js
// holds the browser check and the document limits shared by every data Worker.
//
// The release repository aimesy/mfa-data is private. The viewer reads it
// through this Worker at https://mfa-data.amyc.us/, whose URLs mirror GitHub's:
//   /<ref>/<path>                   a file in the repository (raw.githubusercontent.com)
//   /releases/download/<tag>/<name> a release asset; the release's PDFs live there
//   /ref                            the commit at main
//   /session                        POST a Turnstile token; answers with a session cookie
//
// Two entrypoints:
//   gateway (default export, never cached): CORS preflight, the origin check,
//     the flood guard for each address, the session check and the document
//     limits (gate.js), then a clean request to the Release entrypoint.
//   release (the Release entrypoint, cached by Workers Caching): fetches the
//     file from GitHub with the read-only token and returns it with fresh headers.
// The cache sits in front of each entrypoint, so the gateway must stay
// uncached or a cache hit would skip the checks and the limits.

import { addressKey, chargeDocument, checkSessionAccess, plain, readSession, hasSession, startSession } from "./gate.js";

export const REPO = "aimesy/mfa-data";
export const BRANCH = "main";
// Copied from app.js; check-static.mjs fails if the two differ.
export const RELEASE_PATH = /^(?:(?:sources|evidence|data|docs)\/[A-Za-z0-9._\/-]+|manifest\.json|README\.md)$/;
// Release assets, as the CSVs list them after https://github.com/aimesy/mfa-data/.
// Copied from app.js; check-static.mjs fails if the two differ.
export const ASSET_PATH = /^releases\/download\/([A-Za-z0-9._-]{1,100})\/([A-Za-z0-9._-]{1,200}\.pdf)$/;
const SHA = /^[0-9a-f]{40}$/;
const TAG = /^[A-Za-z0-9._-]{1,100}$/;
const USER_AGENT = "mfa-data-worker (+https://github.com/aimesy/mfa)";

const IMMUTABLE = "public, max-age=31536000, immutable";
const SHORT = "public, max-age=60";
// An asset can be replaced under its name, so it is kept a day, not a year.
const ASSET = "public, max-age=86400";
// The name to asset id map of one release, looked up on each asset miss.
const ASSET_MAP = "public, max-age=600";
const API_VERSION = "2022-11-28";
const NO_STORE = "no-store";

// One immutable public City issuer document; never derive an upstream URL from input.
export const ELK_GROVE_ISSUER_PATH = "/issuer/elk-grove-bdddd857cdc6.pdf";
export const ELK_GROVE_ISSUER_URL = "https://elkgrove.gov/sites/default/files/city-files/city-government/city-council/council-meetings/resolutions/2026/09-23-26-8-2-2026-202.pdf";
const ELK_GROVE_ISSUER_SHA = "bdddd857cdc630284df012840d35eba11c80c6b5484b866678d13a67a76106b3";
const ELK_GROVE_ISSUER_BYTES = 3497898;

// The flood guard for each address (an IPv4 address, or an IPv6 /64): a
// "file" is a request without a byte range; a "slice" is one byte range of a
// file (the viewer reads big reports in 256 KB slices). Each has a limit a
// minute (FILE_LIMITER, SLICE_LIMITER in wrangler.toml).
const RETRY_AFTER_SECONDS = "60"; // the period of FILE_LIMITER and SLICE_LIMITER
const MAX_SLICE = 8 * 1024 * 1024; // a larger range counts as a whole file

// What gate.js needs from this Worker. Sessions: the viewer passes Turnstile,
// the Worker sets a session cookie bound to the address that carries a
// browser ID. REQUIRE_SESSION "true" refuses data requests without one;
// otherwise the state is only reported in X-MFA-Session.
export const GATE = {
  cookiePrefix: "mfa",
  sessionHeader: "X-MFA-Session",
  viewer: "https://mfa.amyc.us",
};

// Open summary files: exact paths that skip the session check (they still
// need an allowed Origin and pass the flood guard). The amyc.us home page
// reads nothing from mfa-data, and mfa-data has no LIVE.md, so none.
export const OPEN_PATHS = [];

// Documents count toward the limits in gate.js; everything else the viewer
// reads (the CSVs, sources/index.csv, evidence/index.json, manifest.json,
// /ref) is an index file and never counts. Documents are the evidence PDFs
// and reports: release assets, and any PDF in the repository. The key names
// one document whatever the ref or byte range.
export function documentKey(target) {
  if (target?.kind === "elk-grove-issuer") return "issuer:elk-grove-bdddd857cdc6";
  if (target?.kind === "asset") return `asset:${target.tag}/${target.name}`;
  if (target?.kind === "file" && /\.pdf$/i.test(target.path)) return `file:${target.path}`;
  return null;
}

const CONTENT_TYPES = {
  pdf: "application/pdf",
  csv: "text/csv; charset=utf-8",
  json: "application/json",
  md: "text/plain; charset=utf-8",
};

const ROBOTS = "User-agent: *\nDisallow: /\n";

// Which file a path names: { kind: "robots" | "ref" | "session" | "file", ref, path },
// { kind: "asset", tag, name }, or null for anything the viewer would never ask for.
export function route(pathname) {
  if (pathname === ELK_GROVE_ISSUER_PATH) return { kind: "elk-grove-issuer" };
  if (pathname === "/robots.txt") return { kind: "robots" };
  if (pathname === "/ref") return { kind: "ref" };
  if (pathname === "/session") return { kind: "session" };
  if (pathname.startsWith("/releases/")) {
    const a = ASSET_PATH.exec(pathname.slice(1));
    return a && !pathname.includes("..") ? { kind: "asset", tag: a[1], name: a[2] } : null;
  }
  const m = /^\/([^/]+)\/(.+)$/.exec(pathname);
  if (!m) return null;
  const [, ref, path] = m;
  if (!(SHA.test(ref) || ref === BRANCH)) return null;
  if (!RELEASE_PATH.test(path) || path.includes("..")) return null;
  return { kind: "file", ref, path };
}

export function allowedOrigins(env) {
  return String(env?.ALLOWED_ORIGINS || "").split(/[\s,]+/).filter(Boolean);
}

// The calling page's origin: Origin when the browser sent one (every fetch()),
// else the origin of Referer (a PDF opened in a new tab). Null unless listed.
export function callerOrigin(request, origins) {
  const origin = request.headers.get("Origin");
  if (origin !== null) return origins.includes(origin) ? origin : null;
  const referer = request.headers.get("Referer");
  if (!referer) return null;
  try {
    const o = new URL(referer).origin;
    return origins.includes(o) ? o : null;
  } catch {
    return null;
  }
}

// A single closed byte range no larger than MAX_SLICE is a slice of that
// size; anything else is a whole file.
export function requestShape(request) {
  const m = /^bytes=(\d+)-(\d+)$/.exec((request.headers.get("Range") || "").trim());
  if (m) {
    const size = Number(m[2]) - Number(m[1]) + 1;
    if (size > 0 && size <= MAX_SLICE) return { slice: true, size };
  }
  return { slice: false, size: 0 };
}

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges, Retry-After, X-Check, X-Limit, X-MFA-Session, X-Trusted-Key",
  };
}

function addVary(headers, name) {
  const vary = headers.get("Vary");
  if (!vary) headers.set("Vary", name);
  else if (!vary.split(",").some((v) => v.trim().toLowerCase() === name.toLowerCase())) headers.set("Vary", `${vary}, ${name}`);
}

// Compress only the two large, identity-decoded CSV representations at the
// uncached gateway, after the normal access and quota checks. Never vary the
// cached Release service's request or response by client coding.
const COMPRESS_CSV = new Set(["data/fee-schedules.csv", "data/reported-fee-collections.csv"]);

export function selectCsvEncoding(request, ranged = false) {
  // Cloudflare normalizes the header before the Worker. The original client
  // value takes precedence, including an explicitly empty header.
  const original = request.cf?.clientAcceptEncoding;
  const header = typeof original === "string" ? original : request.headers.get("Accept-Encoding");
  const weights = new Map();
  for (const item of (header || "").split(",")) {
    const [raw, ...params] = item.trim().split(";");
    const coding = raw.trim().toLowerCase();
    if (!/^(?:[!#$%&'*+.^_\`|~0-9a-z-]+)$/.test(coding)) continue;
    let q = 1;
    if (params.length) {
      const m = params.length === 1 && /^\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)\s*$/i.exec(params[0]);
      q = m ? Number(m[1]) : 0;
    }
    weights.set(coding, Math.min(weights.get(coding) ?? 1, q));
  }
  const gzip = weights.get("gzip") ?? weights.get("*") ?? 0;
  const identity = weights.get("identity") ?? (weights.get("*") === 0 ? 0 : 1);
  if (!ranged && gzip > 0 && (identity === 0 || !weights.has("identity") || gzip >= identity)) return "gzip";
  return identity > 0 ? "identity" : null;
}

function representCsv(out, request, target) {
  if (target.kind !== "file" || !COMPRESS_CSV.has(target.path)) return out;
  // An error, partial response, or unexpected upstream coding must not be
  // transformed. The Release implementation produces decoded identity CSVs.
  if (![200, 206, 304].includes(out.status)) return out;
  addVary(out.headers, "Accept-Encoding");
  if (out.status === 304) return out;
  if (out.headers.has("Content-Encoding")) return out;
  const ranged = out.status === 206 || request.headers.has("Range") || out.headers.has("Content-Range");
  const coding = selectCsvEncoding(request, ranged);
  if (!coding) {
    // Refusal is after the access gate and never returns index data.
    if (out.body) void out.body.cancel().catch(() => {});
    const headers = new Headers(out.headers);
    for (const name of ["Content-Length", "Content-Range", "Content-Encoding", "ETag", "Accept-Ranges", "Last-Modified"]) headers.delete(name);
    headers.set("Cache-Control", "private, no-store");
    headers.set("Content-Type", "text/plain; charset=utf-8");
    return new Response(request.method === "HEAD" ? null : "No acceptable CSV representation.\n", { status: 406, headers });
  }
  if (coding !== "gzip" || !/^text\/csv(?:;|$)/i.test(out.headers.get("Content-Type") || "") ||
      (request.method !== "HEAD" && !out.body)) return out;
  const headers = new Headers(out.headers);
  headers.set("Content-Encoding", "gzip");
  headers.delete("Content-Length");
  headers.set("Accept-Ranges", "none");
  const tag = headers.get("ETag");
  if (tag && /^"[^"]*"$/.test(tag)) headers.set("ETag", "W/" + tag);
  // Workers automatically encode the decoded stream at the transport.
  // Do not add CompressionStream here: it would result in double encoding.
  return new Response(request.method === "HEAD" ? null : out.body, { status: out.status, statusText: out.statusText, headers, encodeBody: "automatic" });
}

// Default export. `release(request)` calls the cached Release entrypoint
// (ctx.exports.Release.fetch in index.js; a stub in the tests). `counters`
// answers the DailyQuota objects for a browser and an address (gate.js
// durableCounters in index.js; memoryCounters in the tests). `log` gets one
// line for each data request (Workers Logs): its kind, session state and
// limit outcome, never an address.
export async function handleGateway(request, env, { release, counters, fetchImpl = fetch, now = Date.now(), log = (line) => console.log(line) } = {}) {
  const url = new URL(request.url);
  const method = request.method;

  if (url.pathname === "/robots.txt" && (method === "GET" || method === "HEAD")) {
    return new Response(method === "HEAD" ? null : ROBOTS, {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400", "X-Robots-Tag": "noindex" },
    });
  }

  const origins = allowedOrigins(env);
  const origin = callerOrigin(request, origins);

  if (method === "OPTIONS") {
    if (!origin) return plain(403, "Forbidden\n");
    return new Response(null, {
      status: 204,
      headers: {
        ...corsHeaders(origin),
        "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Range",
        "Access-Control-Max-Age": "86400",
        "Vary": "Origin",
        "X-Robots-Tag": "noindex",
      },
    });
  }

  if (!origin) return plain(403, "Forbidden\n");
  const cors = { ...corsHeaders(origin), Vary: "Origin" };

  const target = route(url.pathname);
  const methods = target?.kind === "session" ? ["POST"] : ["GET", "HEAD"];
  if (!methods.includes(method)) return plain(405, "Method not allowed\n", { ...cors, Allow: [...methods, "OPTIONS"].join(", ") });

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const address = addressKey(ip);
  const shape = requestShape(request);

  const limiter = shape.slice ? env.SLICE_LIMITER : env.FILE_LIMITER;
  if (limiter) {
    const { success } = await limiter.limit({ key: address });
    if (!success) return plain(429, "Too many requests. Try again in a minute.\n", { ...cors, "Retry-After": RETRY_AFTER_SECONDS });
  }

  if (!target || target.kind === "robots") return plain(404, "Not found\n", cors);
  const cfg = { ...GATE, origins };
  const record = (fields) => log(JSON.stringify(fields));
  if (target.kind === "session") {
    return startSession(request, env, { ip, address, cors, cfg, counters, fetchImpl, now, log: record });
  }

  const open = OPEN_PATHS.includes(url.pathname);
  const docKey = open ? null : documentKey(target);
  const session = await readSession(request, env, address, now, cfg);
  if (!open && !hasSession(session) && env.REQUIRE_SESSION === "true") {
    record({ kind: target.kind, document: Boolean(docKey), slice: shape.slice, session: session.state, outcome: "no session" });
    return plain(401, `Open the database at ${GATE.viewer}; it checks your browser first.\n`, { ...cors, [GATE.sessionHeader]: session.state });
  }

  let outcome = open ? "open" : "index";
  const sessionRefusal = open ? null : await checkSessionAccess(env, { session, cors, cfg, counters, now });
  if (sessionRefusal) return sessionRefusal;
  if (docKey && counters) {
    const charged = await chargeDocument(env, { session, address, key: docKey, cors, cfg, counters, now });
    outcome = charged.outcome;
    if (charged.refusal) {
      record({ kind: target.kind, document: true, slice: shape.slice, session: session.state, outcome });
      return charged.refusal;
    }
  }
  record({ kind: target.kind, document: Boolean(docKey), slice: shape.slice, session: session.state, outcome });

  // A fresh request from the path alone: no query string (the cache key is
  // path plus query) and no headers but Range (Authorization or cookies would
  // make the cache bypass).
  const headers = {};
  const range = request.headers.get("Range");
  if (range) headers.Range = range;
  // Always ask the cache for the same fully verified object for this one
  // issuer PDF. Distinct byte ranges and HEAD must not cause upstream misses.
  const issuer = target.kind === "elk-grove-issuer";
  let res = await release(new Request(new URL(url.pathname, url.origin),
    issuer ? { method: "GET" } : { method, headers }));
  if (issuer && method === "HEAD" && res.status !== 200) {
    if (res.body) await res.body.cancel();
    res = new Response(null, res);
  } else if (issuer && res.status === 200) {
    res = await shapeElkGroveIssuerResponse(res, request);
  }

  const out = new Response(res.body, res);
  // Keep shared caching inside Release. A document must pass the session
  // gate and the limits on every fetch, so the browser keeps none. An index
  // file at a commit never changes and carries no limit, so the browser keeps
  // it: the CSV is read once, not on every page load. /ref and main stay
  // uncached, so each page load still meets the session check.
  out.headers.set("Cache-Control", !docKey && res.status === 200 && /\bimmutable\b/.test(res.headers.get("Cache-Control") || "") ? "private, max-age=31536000, immutable" : "private, no-store");
  for (const name of ["CDN-Cache-Control", "Cloudflare-CDN-Cache-Control", "Surrogate-Control", "Age", "Expires"]) out.headers.delete(name);
  for (const [k, v] of Object.entries(corsHeaders(origin))) out.headers.set(k, v);
  addVary(out.headers, "Origin");
  out.headers.set("X-Robots-Tag", "noindex");
  out.headers.set(GATE.sessionHeader, session.state);
  return representCsv(out, request, target);
}

function upstreamHeaders(env, extra = {}) {
  const headers = { "User-Agent": USER_AGENT, ...extra };
  // Absent in local development while the repository was public.
  if (env?.MFA_DATA_TOKEN) headers.Authorization = `Bearer ${env.MFA_DATA_TOKEN}`;
  return headers;
}

function contentType(path) {
  const ext = /\.([A-Za-z0-9]+)$/.exec(path)?.[1].toLowerCase();
  return CONTENT_TYPES[ext] || "application/octet-stream";
}

// Turns GitHub's answer for one file into the Worker's: fresh headers only.
function fileResponse(res, path, cacheControl, method) {
  if (res.status === 404 || res.status === 410) return plain(404, "Not found\n");
  if (res.status === 416) {
    const cr = res.headers.get("Content-Range");
    return plain(416, "Range not satisfiable\n", cr ? { "Content-Range": cr } : {});
  }
  if (res.status !== 200 && res.status !== 206) return plain(502, `GitHub answered ${res.status}\n`);

  const type = contentType(path);
  const headers = new Headers({
    "Content-Type": type,
    "Cache-Control": cacheControl,
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
  });
  const etag = res.headers.get("ETag");
  if (etag) headers.set("ETag", etag);
  // The runtime decodes a gzip body, so the upstream length would be wrong.
  const length = res.headers.get("Content-Length");
  if (length && !res.headers.get("Content-Encoding")) headers.set("Content-Length", length);
  if (res.status === 206) {
    const cr = res.headers.get("Content-Range");
    if (cr) headers.set("Content-Range", cr);
  }
  if (type !== "application/pdf") headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  return new Response(method === "HEAD" ? null : res.body, { status: res.status, headers });
}

function json(status, body, cacheControl) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": cacheControl, "X-Content-Type-Options": "nosniff" },
  });
}

// Internal (never routed by the gateway): name -> asset id for one release,
// from the API, so an asset miss costs one cached lookup, not a page walk.
async function assetMap(tag, env, fetchImpl) {
  const headers = upstreamHeaders(env, { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": API_VERSION });
  try {
    const rel = await fetchImpl(`https://api.github.com/repos/${REPO}/releases/tags/${encodeURIComponent(tag)}`, { headers });
    if (rel.status === 404) return json(404, { error: "no such release" }, NO_STORE);
    if (!rel.ok) return json(502, { error: `GitHub answered ${rel.status}` }, NO_STORE);
    const { id } = await rel.json();
    const ids = {};
    for (let page = 1; page <= 30; page++) {
      const res = await fetchImpl(`https://api.github.com/repos/${REPO}/releases/${id}/assets?per_page=100&page=${page}`, { headers });
      if (!res.ok) return json(502, { error: `GitHub answered ${res.status}` }, NO_STORE);
      const assets = await res.json();
      for (const a of assets) ids[a.name] = a.id;
      if (assets.length < 100) break;
    }
    return json(200, ids, ASSET_MAP);
  } catch {
    return json(502, { error: "GitHub did not answer" }, NO_STORE);
  }
}

// GitHub hands an asset out through a short-lived signed URL on its own hosts.
function signedAssetUrl(location) {
  try {
    const u = new URL(location);
    return u.protocol === "https:" && /(^|\.)(githubusercontent\.com|github\.com)$/.test(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}

async function assetResponse(request, target, env, fetchImpl, lookup) {
  let ids;
  try {
    ids = await lookup(target.tag);
  } catch {
    ids = undefined;
  }
  if (ids === null) return plain(404, "Not found\n");
  if (!ids) return plain(502, "Could not list the release's assets\n");
  const id = Object.hasOwn(ids, target.name) ? ids[target.name] : null;
  if (!Number.isInteger(id)) return plain(404, "Not found\n");

  const extra = {};
  const range = request.headers.get("Range");
  if (range) extra.Range = range;
  let res;
  try {
    res = await fetchImpl(`https://api.github.com/repos/${REPO}/releases/assets/${id}`, {
      headers: upstreamHeaders(env, { Accept: "application/octet-stream", "X-GitHub-Api-Version": API_VERSION, ...extra }),
      redirect: "manual",
    });
    if (res.status >= 300 && res.status < 400) {
      const signed = signedAssetUrl(res.headers.get("Location"));
      if (!signed) return plain(502, "GitHub sent the asset somewhere unexpected\n");
      // The signed URL carries its own authorization; the token must not follow it.
      res = await fetchImpl(signed, { method: request.method === "HEAD" ? "HEAD" : "GET", headers: { "User-Agent": USER_AGENT, ...extra } });
    }
  } catch {
    return plain(502, "GitHub did not answer\n");
  }
  return fileResponse(res, target.name, ASSET, request.method);
}

// Release entrypoint. Fetches one file, one release asset, or the commit at
// main from GitHub. `lookup(tag)` answers a release's name -> id map (null if
// there is no such release); index.js routes it through the cached /_assets/<tag>.

// Serve byte ranges only after verifying the complete exact response. Do not
// forward credentials, cookies, Range, or redirects to the fixed issuer.

const elkGroveInFlight = new WeakMap();
async function verifiedElkGroveIssuerBytes(fetchImpl) {
  const res = await fetchImpl(ELK_GROVE_ISSUER_URL, {
    method: "GET", redirect: "manual", signal: AbortSignal.timeout(15000),
    headers: { Accept: "application/pdf", "Accept-Encoding": "identity" },
  });
  const n = res.headers.get("Content-Length");
  if (res.status !== 200 || !res.body || (n !== null && n !== String(ELK_GROVE_ISSUER_BYTES))) {
    if (res.body) await res.body.cancel();
    throw Error("issuer unavailable");
  }
  const bytes = new Uint8Array(ELK_GROVE_ISSUER_BYTES);
  const reader = res.body.getReader();
  let filled = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (filled + value.length > bytes.length) {
        await reader.cancel();
        throw Error("issuer length mismatch");
      }
      bytes.set(value, filled);
      filled += value.length;
    }
  } finally { reader.releaseLock(); }
  if (filled !== bytes.length) throw Error("issuer length mismatch");
  const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map(v => v.toString(16).padStart(2, "0")).join("");
  if (digest !== ELK_GROVE_ISSUER_SHA) throw Error("issuer digest mismatch");
  return bytes;
}
async function elkGroveIssuerResponse(request, fetchImpl) {
  if (request.method !== "GET" || request.headers.has("Range")) return plain(405, "Method not allowed\n");
  let pending = elkGroveInFlight.get(fetchImpl);
  if (!pending) {
    pending = verifiedElkGroveIssuerBytes(fetchImpl);
    elkGroveInFlight.set(fetchImpl, pending);
  }
  try {
    const bytes = await pending;
    return new Response(bytes, { headers: {
      "Content-Type": "application/pdf", "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes", "Cache-Control": ASSET, "Content-Length": String(bytes.length),
      "ETag": '"' + ELK_GROVE_ISSUER_SHA + '"',
    } });
  } catch {
    return plain(502, "Verified issuer PDF unavailable\n");
  } finally {
    if (elkGroveInFlight.get(fetchImpl) === pending) elkGroveInFlight.delete(fetchImpl);
  }
}

async function shapeElkGroveIssuerResponse(res, request) {
  // Cached object was verified before storage. Treat unexpected cache metadata
  // as a failure; do not serve a response from a different document.
  const n = ELK_GROVE_ISSUER_BYTES;
  if (res.headers.get("ETag") !== '"' + ELK_GROVE_ISSUER_SHA + '"' ||
      res.headers.get("Content-Length") !== String(n) || res.headers.get("Content-Type") !== "application/pdf") {
    if (res.body) await res.body.cancel();
    return plain(502, "Verified issuer PDF unavailable\n");
  }
  const range = request.headers.get("Range");
  if (range === null) {
    if (request.method !== "HEAD") return res;
    if (res.body) await res.body.cancel();
    return new Response(null, res);
  }
  const m = /^bytes=(\d{0,16})-(\d{0,16})$/.exec(range);
  let start = 0, end = n - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) {
      start = Number(m[1]);
      if (m[2]) end = Math.min(end, Number(m[2]));
    } else {
      start = Math.max(0, n - Number(m[2]));
    }
  } else { start = n; }
  if (start >= n || end < start) {
    if (res.body) await res.body.cancel();
    return plain(416, "Range not satisfiable\n", { "Content-Range": "bytes */" + n });
  }
  const headers = new Headers(res.headers);
  headers.set("Content-Range", "bytes " + start + "-" + end + "/" + n);
  headers.set("Content-Length", String(end - start + 1));
  if (request.method === "HEAD") {
    if (res.body) await res.body.cancel();
    return new Response(null, { status: 206, headers });
  }
  try {
    const buf = await res.arrayBuffer();
    if (buf.byteLength !== n) return plain(502, "Verified issuer PDF unavailable\n");
    return new Response(buf.slice(start, end + 1), { status: 206, headers });
  } catch { return plain(502, "Verified issuer PDF unavailable\n"); }
}

export async function handleRelease(request, env, fetchImpl = fetch, lookup = async () => undefined) {
  const url = new URL(request.url);

  const internal = /^\/_assets\/([^/]+)$/.exec(url.pathname);
  if (internal) return TAG.test(internal[1]) ? assetMap(internal[1], env, fetchImpl) : plain(404, "Not found\n");

  const target = route(url.pathname);
  if (!target || target.kind === "robots" || target.kind === "session") return plain(404, "Not found\n");

  if (target.kind === "ref") {
    let res;
    try {
      res = await fetchImpl(`https://api.github.com/repos/${REPO}/commits/${BRANCH}`, {
        headers: upstreamHeaders(env, { Accept: "application/vnd.github.sha", "X-GitHub-Api-Version": API_VERSION }),
      });
    } catch {
      return plain(502, "GitHub did not answer\n");
    }
    const sha = res.ok ? (await res.text()).trim() : "";
    if (!SHA.test(sha)) return plain(502, `GitHub answered ${res.status} for ${BRANCH}\n`);
    return new Response(sha, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": SHORT,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  }

  if (target.kind === "asset") return assetResponse(request, target, env, fetchImpl, lookup);
  if (target.kind === "elk-grove-issuer") return elkGroveIssuerResponse(request, fetchImpl);

  const extra = {};
  const range = request.headers.get("Range");
  if (range) extra.Range = range;
  let res;
  try {
    res = await fetchImpl(`https://raw.githubusercontent.com/${REPO}/${target.ref}/${target.path}`, {
      method: request.method === "HEAD" ? "HEAD" : "GET",
      headers: upstreamHeaders(env, extra),
    });
  } catch {
    return plain(502, "GitHub did not answer\n");
  }
  return fileResponse(res, target.path, SHA.test(target.ref) ? IMMUTABLE : SHORT, request.method);
}
