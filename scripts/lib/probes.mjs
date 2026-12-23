import {
  classifyHttpProbe,
  classifyRemoteUrl,
  isValidNpmName,
  pickBestStatus,
} from "./filters.mjs";

const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_BODY_BYTES = 256 * 1024;
const MAX_REDIRECTS = 3;

const INIT_BODY = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: {
      name: "o-hub-validator",
      version: "1.0.0",
    },
  },
});

const TRANSIENT_ERROR_CODES = new Set([
  "ABORT_ERR",
  "ECONNRESET",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);

function classifyFetchError(error) {
  const code = error?.cause?.code ?? error?.code ?? "";
  if (
    error?.name === "TimeoutError" ||
    error?.name === "AbortError" ||
    code === "ABORT_ERR" ||
    code === 20
  ) {
    return { status: "transient_error", reason: "timeout" };
  }
  if (TRANSIENT_ERROR_CODES.has(code)) {
    return { status: "transient_error", reason: String(code).toLowerCase() };
  }
  const label = typeof code === "string" && code ? code : error?.name || "network_error";
  return { status: "dead", reason: String(label).toLowerCase() };
}

async function readBoundedText(response, maxBytes = MAX_BODY_BYTES) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

/** Follow redirects manually so every hop stays HTTPS, non-retired, and public. */
async function fetchWithSafeRedirects(rawUrl, init, timeoutMs, fetchImpl) {
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const check = classifyRemoteUrl(current);
    if (!check.valid) {
      return { blocked: true, reason: check.reason };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(check.url, {
        ...init,
        redirect: "manual",
        signal: controller.signal,
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => {});
        if (!location) {
          return { blocked: true, reason: `redirect_no_location_${response.status}` };
        }
        current = new URL(location, check.url).toString();
        continue;
      }
      return { blocked: false, response, finalUrl: check.url };
    } finally {
      clearTimeout(timer);
    }
  }
  return { blocked: true, reason: "too_many_redirects" };
}

/** Probe an HTTPS Streamable HTTP MCP endpoint with a real `initialize` handshake. */
export async function probeRemoteMcp(rawUrl, options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  const urlCheck = classifyRemoteUrl(rawUrl);
  if (!urlCheck.valid) {
    if (urlCheck.reason === "templated_remote") {
      return { url: rawUrl, status: "templated_remote", reason: "templated_remote" };
    }
    return { url: rawUrl, status: "dead", reason: urlCheck.reason };
  }

  try {
    const result = await fetchWithSafeRedirects(
      urlCheck.url,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "user-agent": "O-Hub-Validator/1.0 (+https://github.com/lukagray-dev/O-Hub)",
        },
        body: INIT_BODY,
      },
      timeoutMs,
      fetchImpl,
    );
    if (result.blocked) {
      return { url: rawUrl, status: "dead", reason: result.reason };
    }
    const { response } = result;
    const contentType = response.headers.get("content-type") ?? "";
    const bodyText = await readBoundedText(response).catch(() => "");
    const classified = classifyHttpProbe(response.status, response.headers, contentType, bodyText);
    return { url: rawUrl, httpStatus: response.status, ...classified };
  } catch (error) {
    return { url: rawUrl, ...classifyFetchError(error) };
  }
}

/** Verify an npm package and optional exact version against registry.npmjs.org. */
export async function verifyNpmPackage(identifier, version, options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const cache = options.npmCache ?? new Map();

  if (!isValidNpmName(identifier)) {
    return { registryType: "npm", identifier, version, status: "dead", reason: "invalid_npm_name" };
  }

  let metadataPromise = cache.get(identifier);
  if (!metadataPromise) {
    const encoded = identifier.startsWith("@")
      ? `@${encodeURIComponent(identifier.slice(1).split("/")[0])}%2F${encodeURIComponent(identifier.slice(1).split("/")[1])}`
      : encodeURIComponent(identifier);
    metadataPromise = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchImpl(`https://registry.npmjs.org/${encoded}`, {
          headers: {
            accept: "application/vnd.npm.install-v1+json, application/json",
            "user-agent": "O-Hub-Validator/1.0",
          },
          signal: controller.signal,
        });
        if (res.status === 404 || res.status === 410) {
          return { missing: true, reason: `npm_${res.status}` };
        }
        if (res.status === 429 || res.status >= 500) {
          return { transient: true, reason: `npm_${res.status}` };
        }
        if (!res.ok) {
          return { missing: true, reason: `npm_${res.status}` };
        }
        return { data: await res.json() };
      } catch (error) {
        const classified = classifyFetchError(error);
        return classified.status === "transient_error"
          ? { transient: true, reason: classified.reason }
          : { missing: true, reason: classified.reason };
      } finally {
        clearTimeout(timer);
      }
    })();
    cache.set(identifier, metadataPromise);
  }

  const meta = await metadataPromise;
  if (meta.missing) {
    return { registryType: "npm", identifier, version, status: "dead", reason: meta.reason };
  }
  if (meta.transient) {
    return { registryType: "npm", identifier, version, status: "transient_error", reason: meta.reason };
  }

  const pkg = meta.data;
  const targetVersion = version || pkg?.["dist-tags"]?.latest;
  const versions = pkg?.versions;
  if (!targetVersion || !versions || !Object.hasOwn(versions, targetVersion)) {
    return { registryType: "npm", identifier, version, status: "dead", reason: "npm_version_missing" };
  }
  const release = versions[targetVersion];
  if (typeof release?.deprecated === "string" && release.deprecated.trim().length > 0) {
    return { registryType: "npm", identifier, version: targetVersion, status: "dead", reason: "npm_deprecated" };
  }
  const hasBin =
    (typeof release?.bin === "string" && release.bin.trim().length > 0) ||
    (release?.bin && typeof release.bin === "object" && Object.keys(release.bin).length > 0);
  if (!hasBin) {
    return { registryType: "npm", identifier, version: targetVersion, status: "dead", reason: "npm_no_bin" };
  }
  return {
    registryType: "npm",
    identifier,
    version: targetVersion,
    status: "package_verified",
    reason: "npm_verified",
  };
}

/** Verify a PyPI package and optional version against pypi.org. */
export async function verifyPypiPackage(identifier, version, options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const cache = options.pypiCache ?? new Map();

  if (typeof identifier !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(identifier)) {
    return { registryType: "pypi", identifier, version, status: "dead", reason: "invalid_pypi_name" };
  }

  let metadataPromise = cache.get(identifier.toLowerCase());
  if (!metadataPromise) {
    metadataPromise = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchImpl(`https://pypi.org/pypi/${encodeURIComponent(identifier)}/json`, {
          headers: {
            accept: "application/json",
            "user-agent": "O-Hub-Validator/1.0",
          },
          signal: controller.signal,
        });
        if (res.status === 404 || res.status === 410) {
          return { missing: true, reason: `pypi_${res.status}` };
        }
        if (res.status === 429 || res.status >= 500) {
          return { transient: true, reason: `pypi_${res.status}` };
        }
        if (!res.ok) {
          return { missing: true, reason: `pypi_${res.status}` };
        }
        return { data: await res.json() };
      } catch (error) {
        const classified = classifyFetchError(error);
        return classified.status === "transient_error"
          ? { transient: true, reason: classified.reason }
          : { missing: true, reason: classified.reason };
      } finally {
        clearTimeout(timer);
      }
    })();
    cache.set(identifier.toLowerCase(), metadataPromise);
  }

  const meta = await metadataPromise;
  if (meta.missing) {
    return { registryType: "pypi", identifier, version, status: "dead", reason: meta.reason };
  }
  if (meta.transient) {
    return { registryType: "pypi", identifier, version, status: "transient_error", reason: meta.reason };
  }

  const releases = meta.data?.releases ?? {};
  const targetVersion = version || meta.data?.info?.version;
  if (!targetVersion || !Object.hasOwn(releases, targetVersion)) {
    return { registryType: "pypi", identifier, version, status: "dead", reason: "pypi_version_missing" };
  }
  const files = releases[targetVersion];
  if (!Array.isArray(files) || files.length === 0 || files.every((file) => file?.yanked)) {
    return { registryType: "pypi", identifier, version: targetVersion, status: "dead", reason: "pypi_yanked" };
  }
  return {
    registryType: "pypi",
    identifier,
    version: targetVersion,
    status: "package_verified",
    reason: "pypi_verified",
  };
}

/**
 * Evaluate a single RegistryRecord's remotes and packages.
 * Keeps only verified/live remotes and packages unless `allowlisted` is true.
 */
export async function evaluateServerRecord(record, context = {}) {
  const server = record.server;
  const remotes = Array.isArray(server.remotes) ? server.remotes : [];
  const packages = Array.isArray(server.packages) ? server.packages : [];

  const remoteChecks = [];
  const keptRemotes = [];
  for (const remote of remotes) {
    const check = await probeRemoteMcp(remote?.url, context);
    remoteChecks.push(check);
    if (
      check.status === "healthy" ||
      check.status === "auth_required" ||
      check.status === "jsonrpc_endpoint"
    ) {
      keptRemotes.push(remote);
    }
  }

  const packageChecks = [];
  const keptPackages = [];
  for (const pkg of packages) {
    const registryType = String(pkg?.registryType ?? "").toLowerCase();
    let check;
    if (registryType === "npm") {
      const baseUrl = pkg?.registryBaseUrl;
      if (
        baseUrl &&
        baseUrl !== "https://registry.npmjs.org" &&
        baseUrl !== "https://registry.npmjs.org/"
      ) {
        check = {
          registryType,
          identifier: pkg?.identifier,
          version: pkg?.version,
          status: "unverified_package",
          reason: "custom_npm_registry",
        };
      } else {
        check = await verifyNpmPackage(pkg?.identifier, pkg?.version, context);
      }
    } else if (registryType === "pypi") {
      check = await verifyPypiPackage(pkg?.identifier, pkg?.version, context);
    } else if (registryType) {
      check = {
        registryType,
        identifier: pkg?.identifier,
        version: pkg?.version,
        status: "unverified_package",
        reason: `unverified_${registryType}`,
      };
    } else {
      check = {
        registryType: "unknown",
        identifier: pkg?.identifier,
        version: pkg?.version,
        status: "dead",
        reason: "missing_registry_type",
      };
    }
    packageChecks.push(check);
    if (check.status === "package_verified" || check.status === "unverified_package") {
      keptPackages.push(pkg);
    }
  }

  const allStatuses = [
    ...remoteChecks.map((c) => c.status),
    ...packageChecks.map((c) => c.status),
  ];
  const bestStatus = allStatuses.length > 0 ? pickBestStatus(allStatuses) : "dead";
  const reason =
    remoteChecks.find((c) => c.status === bestStatus)?.reason ??
    packageChecks.find((c) => c.status === bestStatus)?.reason ??
    (remotes.length === 0 && packages.length === 0 ? "no_remotes_or_packages" : "all_checks_failed");

  return {
    status: bestStatus,
    reason,
    remoteChecks,
    packageChecks,
    sanitizedRecord: {
      ...record,
      server: {
        ...server,
        remotes: keptRemotes,
        packages: keptPackages,
      },
    },
  };
}
