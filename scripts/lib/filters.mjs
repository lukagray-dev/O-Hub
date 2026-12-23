import { createHash } from "node:crypto";

export const RETIRED_HOSTS = new Set(["server.smithery.ai", "run.tools"]);

export const KEEPING_STATUSES = new Set([
  "healthy",
  "auth_required",
  "jsonrpc_endpoint",
  "package_verified",
  "unverified_package",
  "allowlisted",
  "first_party",
]);

const STATUS_PRIORITY = [
  "first_party",
  "allowlisted",
  "healthy",
  "auth_required",
  "jsonrpc_endpoint",
  "package_verified",
  "unverified_package",
  "transient_error",
  "templated_remote",
  "dead",
];

/** Match retired Smithery proxy hosts rather than URL substrings. */
export function isRetiredHost(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase().replace(/\.+$/, "");
    return RETIRED_HOSTS.has(host) || host.endsWith(".run.tools");
  } catch {
    return false;
  }
}

/** Reject loopback, RFC1918, link-local, CGNAT, and reserved IP literals to avoid SSRF in CI. */
export function isPrivateOrReservedHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/\.+$/, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  // Strip IPv6 brackets from URL.hostname.
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;

  // IPv4 literal check.
  const ipv4 = bare.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
    return false;
  }

  // IPv6 literal check.
  if (bare.includes(":")) {
    if (bare === "::" || bare === "::1") return true;
    if (bare.startsWith("fc") || bare.startsWith("fd")) return true;
    if (bare.startsWith("fe8") || bare.startsWith("fe9") || bare.startsWith("fea") || bare.startsWith("feb")) {
      return true;
    }
    const mapped = bare.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
    if (mapped) return isPrivateOrReservedHost(mapped[1]);
    // Hex-encoded IPv4-mapped form from URL normalization (e.g. ::ffff:7f00:1).
    const mappedHex = bare.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const hi = Number.parseInt(mappedHex[1], 16);
      const lo = Number.parseInt(mappedHex[2], 16);
      return isPrivateOrReservedHost(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
  }

  return false;
}

/** Classify a remote URL before attempting an outbound probe. */
export function classifyRemoteUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { valid: false, reason: "empty_url" };
  }
  if (isRetiredHost(rawUrl)) {
    return { valid: false, reason: "retired_host" };
  }
  if (/[{}]|%7[bd]/i.test(rawUrl)) {
    return { valid: false, reason: "templated_remote" };
  }
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return { valid: false, reason: "invalid_url" };
  }
  if (url.protocol !== "https:") {
    return { valid: false, reason: "non_https" };
  }
  if (url.username || url.password || url.hash) {
    return { valid: false, reason: "unsafe_url" };
  }
  if (isPrivateOrReservedHost(url.hostname)) {
    return { valid: false, reason: "private_host" };
  }
  return { valid: true, url: url.toString() };
}

/** Validate npm package names using the same rules as Operon's installer. */
export function isValidNpmName(name) {
  if (typeof name !== "string" || !name || name.length > 214) return false;
  const validSegment = (segment) =>
    /^[a-z0-9][a-z0-9._-]*$/.test(segment);
  if (name.startsWith("@")) {
    const slash = name.indexOf("/");
    if (slash === -1 || name.indexOf("/", slash + 1) !== -1) return false;
    return validSegment(name.slice(1, slash)) && validSegment(name.slice(slash + 1));
  }
  return validSegment(name);
}

/** Deterministic filesystem- and URL-safe key matching Operon's SHA-256 lookup. */
export function resolveServerKey(name) {
  return createHash("sha256").update(String(name), "utf8").digest("hex");
}

function getHeader(headers, key) {
  if (!headers) return undefined;
  const needle = key.toLowerCase();
  if (typeof headers.get === "function") {
    return headers.get(key) ?? headers.get(needle) ?? undefined;
  }
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === needle) return v;
  }
  return undefined;
}

/** Extract the first JSON-RPC payload from either JSON or SSE responses. */
export function extractJsonRpcPayload(contentType, bodyText) {
  const text = String(bodyText ?? "").trim();
  if (!text) return null;
  const ct = String(contentType ?? "").toLowerCase();

  const tryParse = (raw) => {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  };

  if (ct.includes("text/event-stream") || text.startsWith("event:") || text.startsWith("data:")) {
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      const parsed = tryParse(data);
      if (parsed && parsed.jsonrpc === "2.0") return parsed;
    }
    return null;
  }

  const parsed = tryParse(text);
  if (parsed && parsed.jsonrpc === "2.0") return parsed;
  return null;
}

function isMcpInitializeResult(payload) {
  if (!payload || typeof payload !== "object" || payload.jsonrpc !== "2.0") return false;
  const result = payload.result;
  if (!result || typeof result !== "object") return false;
  return Boolean(
    typeof result.protocolVersion === "string" ||
      (result.serverInfo && typeof result.serverInfo === "object") ||
      (result.capabilities && typeof result.capabilities === "object"),
  );
}

/** Classify an MCP Streamable HTTP `initialize` probe response. */
export function classifyHttpProbe(status, headers, contentType, bodyText) {
  const wwwAuth = getHeader(headers, "www-authenticate");
  if (status === 401 || status === 403 || (typeof wwwAuth === "string" && wwwAuth.trim().length > 0)) {
    return { status: "auth_required", reason: `http_${status}` };
  }

  const payload = extractJsonRpcPayload(contentType, bodyText);
  if (status >= 200 && status < 300) {
    if (isMcpInitializeResult(payload)) {
      return { status: "healthy", reason: "mcp_initialize_ok" };
    }
    if (payload && payload.error && typeof payload.error === "object") {
      return { status: "jsonrpc_endpoint", reason: "jsonrpc_error_on_2xx" };
    }
    return { status: "dead", reason: "non_mcp_2xx_response" };
  }

  if (status === 400 || status === 406 || status === 415) {
    if (payload && payload.error && typeof payload.error === "object") {
      return { status: "jsonrpc_endpoint", reason: `jsonrpc_error_${status}` };
    }
    return { status: "dead", reason: `http_${status}` };
  }

  if (status === 429 || status === 502 || status === 503 || status === 504) {
    return { status: "transient_error", reason: `http_${status}` };
  }

  return { status: "dead", reason: `http_${status}` };
}

/** Choose the strongest health status across a server's remotes and packages. */
export function pickBestStatus(statuses) {
  let best = "dead";
  let bestRank = STATUS_PRIORITY.indexOf(best);
  for (const s of statuses) {
    const rank = STATUS_PRIORITY.indexOf(s);
    if (rank !== -1 && (bestRank === -1 || rank < bestRank)) {
      best = s;
      bestRank = rank;
    }
  }
  return best;
}

/**
 * Apply consecutive-strike hysteresis for transient failures.
 * Hard failures drop immediately; transient errors preserve previously kept entries
 * until `maxStrikes` consecutive runs fail.
 */
export function applyStrikePolicy(prevEntry, status, maxStrikes = 3) {
  if (KEEPING_STATUSES.has(status)) {
    return { keep: true, strikes: 0 };
  }
  if (status === "transient_error") {
    const prevStrikes = Number.isInteger(prevEntry?.strikes) ? prevEntry.strikes : 0;
    const strikes = prevStrikes + 1;
    if (prevEntry?.kept && strikes < maxStrikes) {
      return { keep: true, strikes };
    }
    return { keep: false, strikes };
  }
  return { keep: false, strikes: maxStrikes };
}

/** Guard against publishing a dramatically shrunken catalog after an upstream outage. */
export function isWipeoutDrop(prevCount, nextCount, minBaseline = 50, maxDropRatio = 0.5) {
  if (!Number.isFinite(prevCount) || prevCount < minBaseline) return false;
  return nextCount < prevCount * (1 - maxDropRatio);
}
