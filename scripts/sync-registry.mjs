import fs from "node:fs";
import path from "node:path";

import { applyStrikePolicy, isWipeoutDrop } from "./lib/filters.mjs";
import { evaluateServerRecord } from "./lib/probes.mjs";
import { UPSTREAM_REGISTRY_URL, writeStaticRegistry } from "./lib/registry-output.mjs";

const OFFICIAL_META_KEY = "io.modelcontextprotocol.registry/official";
const OHUB_META_KEY = "io.o-hub/health";
const MAX_STRIKES = 3;

function parseArgs(argv) {
  const args = {
    out: "dist",
    cache: "state/health-cache.json",
    curation: "curation",
    upstream: UPSTREAM_REGISTRY_URL,
    concurrency: 12,
    timeoutMs: 8_000,
    maxServers: Infinity,
    skipProbes: false,
    force: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${flag}`);
      return argv[++i];
    };
    if (flag === "--out") args.out = next();
    else if (flag === "--cache") args.cache = next();
    else if (flag === "--curation") args.curation = next();
    else if (flag === "--upstream") args.upstream = next();
    else if (flag === "--concurrency") args.concurrency = Math.max(1, Number(next()) || 12);
    else if (flag === "--timeout-ms") args.timeoutMs = Math.max(1_000, Number(next()) || 8_000);
    else if (flag === "--max-servers") args.maxServers = Math.max(1, Number(next()) || Infinity);
    else if (flag === "--skip-probes") args.skipProbes = true;
    else if (flag === "--force") args.force = true;
    else throw new Error(`Unknown flag: ${flag}`);
  }
  return args;
}

function readJsonOrDefault(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    if (err?.code === "ENOENT") return fallback;
    throw new Error(`Failed to parse ${filePath}: ${err.message}`);
  }
}

async function fetchJsonWithRetry(url, timeoutMs = 15_000, retries = 3) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: {
          accept: "application/json",
          "user-agent": "O-Hub-Sync/1.0 (+https://github.com/lukagray-dev/O-Hub)",
        },
        signal: controller.signal,
      });
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        const delay = 500 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      if (!res.ok) {
        throw new Error(`Upstream HTTP ${res.status} for ${url}`);
      }
      return await res.json();
    } catch (err) {
      if (attempt >= retries) throw err;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`Unreachable retry loop for ${url}`);
}

async function fetchActiveFromHistory(upstream, name, timeoutMs) {
  const encoded = encodeURIComponent(name);
  let cursor = null;
  const seen = new Set();
  let best = null;
  while (true) {
    const url = new URL(`${upstream.replace(/\/$/, "")}/${encoded}/versions`);
    url.searchParams.set("limit", "100");
    if (cursor) url.searchParams.set("cursor", cursor);
    const page = await fetchJsonWithRetry(url.toString(), timeoutMs, 2);
    for (const candidate of page.servers ?? []) {
      const meta = candidate?._meta?.[OFFICIAL_META_KEY];
      if (meta?.status !== "active") continue;
      const pub = meta?.publishedAt ? Date.parse(meta.publishedAt) : 0;
      const bestPub = best?._meta?.[OFFICIAL_META_KEY]?.publishedAt
        ? Date.parse(best._meta[OFFICIAL_META_KEY].publishedAt)
        : -1;
      if (!best || pub > bestPub) best = candidate;
    }
    const next = page?.metadata?.nextCursor;
    if (!next || seen.has(next)) return best;
    seen.add(next);
    cursor = next;
  }
}

async function fetchUpstreamRecords(upstream, maxServers, timeoutMs) {
  const records = [];
  const seenNames = new Set();
  const seenCursors = new Set();
  let cursor = null;
  let deprecatedResolved = 0;
  let droppedStatus = 0;

  while (records.length < maxServers) {
    const url = new URL(upstream);
    url.searchParams.set("version", "latest");
    url.searchParams.set("limit", String(Math.min(100, maxServers - records.length)));
    if (cursor) url.searchParams.set("cursor", cursor);
    const page = await fetchJsonWithRetry(url.toString(), timeoutMs);
    const entries = Array.isArray(page.servers) ? page.servers : [];
    for (const entry of entries) {
      if (records.length >= maxServers) break;
      const name = entry?.server?.name;
      if (!name || seenNames.has(name)) continue;
      seenNames.add(name);
      const status = entry?._meta?.[OFFICIAL_META_KEY]?.status;
      if (status === "active") {
        records.push(entry);
      } else if (status === "deprecated") {
        try {
          const active = await fetchActiveFromHistory(upstream, name, timeoutMs);
          if (active) {
            records.push(active);
            deprecatedResolved++;
          } else {
            droppedStatus++;
          }
        } catch {
          droppedStatus++;
        }
      } else {
        droppedStatus++;
      }
    }
    const next = page?.metadata?.nextCursor;
    if (!next || seenCursors.has(next) || entries.length === 0) break;
    seenCursors.add(next);
    cursor = next;
  }

  return { records, deprecatedResolved, droppedStatus };
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      results[current] = await fn(items[current], current);
    }
  });
  await Promise.all(workers);
  return results;
}

const STATUS_SORT_ORDER = {
  first_party: 0,
  allowlisted: 1,
  healthy: 2,
  auth_required: 3,
  jsonrpc_endpoint: 4,
  package_verified: 5,
  unverified_package: 6,
  transient_error: 7,
};

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const nowIso = new Date().toISOString();

  const allowlistDoc = readJsonOrDefault(path.join(args.curation, "allowlist.json"), { servers: [] });
  const denylistDoc = readJsonOrDefault(path.join(args.curation, "denylist.json"), { servers: [] });
  const firstPartyDoc = readJsonOrDefault(path.join(args.curation, "first-party.json"), { records: [] });
  const prevCache = readJsonOrDefault(args.cache, { version: 1, kept_count: 0, entries: {} });

  const allowlist = new Set(Array.isArray(allowlistDoc.servers) ? allowlistDoc.servers : []);
  const denylist = new Map();
  for (const item of Array.isArray(denylistDoc.servers) ? denylistDoc.servers : []) {
    if (typeof item === "string") denylist.set(item, "denylisted");
    else if (item?.name) denylist.set(item.name, item.reason || "denylisted");
  }

  console.log(`Fetching upstream registry from ${args.upstream}...`);
  const upstream = await fetchUpstreamRecords(args.upstream, args.maxServers, args.timeoutMs);
  console.log(
    `Fetched ${upstream.records.length} active upstream servers (${upstream.deprecatedResolved} resolved from deprecated history, ${upstream.droppedStatus} dropped non-active).`,
  );

  // First-party entries override any upstream entry sharing the same name.
  const firstPartyNames = new Set();
  const candidates = [];
  for (const record of Array.isArray(firstPartyDoc.records) ? firstPartyDoc.records : []) {
    if (record?.server?.name) {
      firstPartyNames.add(record.server.name);
      candidates.push({ record, isFirstParty: true });
    }
  }
  for (const record of upstream.records) {
    if (!firstPartyNames.has(record.server.name)) {
      candidates.push({ record, isFirstParty: false });
    }
  }

  const droppedCounts = {};
  const countDrop = (reason) => {
    droppedCounts[reason] = (droppedCounts[reason] ?? 0) + 1;
  };
  if (upstream.droppedStatus > 0) droppedCounts.non_active = upstream.droppedStatus;

  const npmCache = new Map();
  const pypiCache = new Map();
  const nextCacheEntries = {};
  const keptRecords = [];

  const evaluated = await mapWithConcurrency(candidates, args.concurrency, async ({ record, isFirstParty }) => {
    const name = record.server.name;
    if (isFirstParty) {
      return { name, keep: true, status: "first_party", reason: "first_party", record, strikes: 0 };
    }
    if (denylist.has(name)) {
      return { name, keep: false, status: "denied", reason: "denylisted", record, strikes: MAX_STRIKES };
    }
    if (args.skipProbes) {
      return { name, keep: true, status: allowlist.has(name) ? "allowlisted" : "unverified_package", reason: "skip_probes", record, strikes: 0 };
    }

    const result = await evaluateServerRecord(record, {
      timeoutMs: args.timeoutMs,
      npmCache,
      pypiCache,
    });
    if (allowlist.has(name)) {
      return {
        name,
        keep: true,
        status: result.status === "dead" || result.status === "templated_remote" ? "allowlisted" : result.status,
        reason: "allowlisted",
        record: result.sanitizedRecord.server.remotes.length || result.sanitizedRecord.server.packages.length
          ? result.sanitizedRecord
          : record,
        strikes: 0,
      };
    }

    const prevEntry = prevCache.entries?.[name];
    const policy = applyStrikePolicy(prevEntry, result.status, MAX_STRIKES);
    return {
      name,
      keep: policy.keep,
      status: result.status,
      reason: result.reason,
      // On transient grace retention, keep original record so remotes/packages aren't wiped by a timeout.
      record: result.status === "transient_error" && policy.keep ? record : result.sanitizedRecord,
      strikes: policy.strikes,
    };
  });

  for (const item of evaluated) {
    nextCacheEntries[item.name] = {
      kept: item.keep,
      status: item.status,
      reason: item.reason,
      strikes: item.strikes,
      checkedAt: nowIso,
    };
    if (!item.keep) {
      countDrop(item.reason);
      continue;
    }
    const enriched = {
      ...item.record,
      _meta: {
        ...(item.record._meta ?? {}),
        [OHUB_META_KEY]: {
          status: item.status,
          reason: item.reason,
          checkedAt: nowIso,
        },
      },
    };
    keptRecords.push({ status: item.status, name: item.name, record: enriched });
  }

  // Prevent accidentally publishing an empty/shrunken catalog during upstream outages.
  const prevKeptCount = Number(prevCache.kept_count ?? 0);
  if (!args.force && args.maxServers === Infinity && isWipeoutDrop(prevKeptCount, keptRecords.length)) {
    throw new Error(
      `Refusing to publish: kept server count dropped from ${prevKeptCount} to ${keptRecords.length} (>50%). Pass --force to override.`,
    );
  }

  keptRecords.sort((a, b) => {
    const rankA = STATUS_SORT_ORDER[a.status] ?? 99;
    const rankB = STATUS_SORT_ORDER[b.status] ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    return a.name.localeCompare(b.name);
  });

  const nextCache = {
    version: 1,
    generated_at: nowIso,
    kept_count: keptRecords.length,
    entries: nextCacheEntries,
  };

  const stats = {
    upstream: upstream.records.length + upstream.droppedStatus,
    active_inspected: candidates.length,
    deprecated_resolved: upstream.deprecatedResolved,
    kept: keptRecords.length,
    dropped: droppedCounts,
  };

  const meta = writeStaticRegistry({
    outDir: args.out,
    records: keptRecords.map((item) => item.record),
    stats,
    healthCache: nextCache,
    generatedAt: nowIso,
    sourceRegistry: args.upstream,
  });

  fs.mkdirSync(path.dirname(args.cache), { recursive: true });
  fs.writeFileSync(args.cache, JSON.stringify(nextCache), "utf8");

  console.log(
    `Done: kept ${meta.total_servers}/${stats.upstream} servers across ${meta.page_count} page(s). Dropped:`,
    droppedCounts,
  );
}

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exit(1);
});
