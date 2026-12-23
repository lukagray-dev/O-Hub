import fs from "node:fs";
import path from "node:path";

import { applyStrikePolicy, isWipeoutDrop } from "./lib/filters.mjs";
import { MAX_MARKETPLACE_ENTRIES, toPluginSlug, writeMarketplaceCatalogs } from "./lib/marketplace-output.mjs";
import { evaluateServerRecord } from "./lib/probes.mjs";
import { writeStaticRegistry } from "./lib/registry-output.mjs";

const OFFICIAL_META_KEY = "io.modelcontextprotocol.registry/official";
const OHUB_META_KEY = "io.o-hub/health";
const MAX_STRIKES = 3;

function parseArgs(argv) {
  const args = {
    out: "dist",
    repoRoot: ".",
    cache: "state/health-cache.json",
    curation: "curation",
    concurrency: 16,
    timeoutMs: 8_000,
    skipProbes: false,
    skipMarketplace: false,
    force: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${flag}`);
      return argv[++i];
    };
    if (flag === "--out") args.out = next();
    else if (flag === "--repo-root") args.repoRoot = next();
    else if (flag === "--cache") args.cache = next();
    else if (flag === "--curation") args.curation = next();
    else if (flag === "--concurrency") args.concurrency = Math.max(1, Number(next()) || 16);
    else if (flag === "--timeout-ms") args.timeoutMs = Math.max(1_000, Number(next()) || 8_000);
    else if (flag === "--skip-probes") args.skipProbes = true;
    else if (flag === "--skip-marketplace") args.skipMarketplace = true;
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

function curatedEntryToRecord(entry, nowIso) {
  return {
    slug: entry.slug,
    skipProbe: entry.skipProbe === true,
    record: {
      server: {
        name: entry.name,
        title: entry.title,
        description: entry.description ?? "",
        ...(entry.version ? { version: entry.version } : {}),
        ...(entry.websiteUrl ? { websiteUrl: entry.websiteUrl } : {}),
        ...(entry.repository ? { repository: entry.repository } : {}),
        ...(entry.icons ? { icons: entry.icons } : {}),
        remotes: Array.isArray(entry.remotes) ? entry.remotes : [],
        packages: Array.isArray(entry.packages) ? entry.packages : [],
      },
      _meta: {
        [OFFICIAL_META_KEY]: {
          status: "active",
          publishedAt: nowIso,
        },
      },
    },
  };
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

  const firstPartyDoc = readJsonOrDefault(path.join(args.curation, "first-party.json"), { records: [] });
  const curatedDoc = readJsonOrDefault(path.join(args.curation, "curated.json"), { entries: [] });
  const skillsDoc = readJsonOrDefault(path.join(args.curation, "skills.json"), { entries: [] });
  const prevCache = readJsonOrDefault(args.cache, { version: 1, kept_count: 0, entries: {} });

  const firstPartyRecords = Array.isArray(firstPartyDoc.records) ? firstPartyDoc.records : [];
  const curatedEntries = Array.isArray(curatedDoc.entries) ? curatedDoc.entries : [];
  const skillsEntries = Array.isArray(skillsDoc.entries) ? skillsDoc.entries : [];

  // Deduplicate first-party over curated entries by server name.
  const seenNames = new Set();
  const candidates = [];
  for (const record of firstPartyRecords) {
    const name = record?.server?.name;
    if (!name || seenNames.has(name)) continue;
    seenNames.add(name);
    candidates.push({ slug: record.slug, skipProbe: false, record, isFirstParty: true });
  }
  for (const entry of curatedEntries) {
    if (!entry?.name || seenNames.has(entry.name)) continue;
    seenNames.add(entry.name);
    candidates.push({ ...curatedEntryToRecord(entry, nowIso), isFirstParty: false });
  }

  if (candidates.length + skillsEntries.length > MAX_MARKETPLACE_ENTRIES) {
    throw new Error(
      `Curated catalog (${candidates.length} MCPs + ${skillsEntries.length} skills) exceeds ${MAX_MARKETPLACE_ENTRIES} entries.`,
    );
  }

  console.log(
    `Checking ${candidates.length} curated MCP server(s) (${firstPartyRecords.length} first-party, ${curatedEntries.length} curated) and ${skillsEntries.length} skill repo(s)...`,
  );

  const droppedCounts = {};
  const countDrop = (reason) => {
    droppedCounts[reason] = (droppedCounts[reason] ?? 0) + 1;
  };

  const npmCache = new Map();
  const pypiCache = new Map();
  const nextCacheEntries = {};
  const keptItems = [];

  const evaluated = await mapWithConcurrency(
    candidates,
    args.concurrency,
    async ({ slug, skipProbe, record, isFirstParty }) => {
      const name = record.server.name;
      if (isFirstParty) {
        return { slug, name, keep: true, status: "first_party", reason: "first_party", record, strikes: 0 };
      }
      if (skipProbe || args.skipProbes) {
        return {
          slug,
          name,
          keep: true,
          status: skipProbe ? "allowlisted" : "unverified_package",
          reason: skipProbe ? "skip_probe" : "skip_probes",
          record,
          strikes: 0,
        };
      }

      const result = await evaluateServerRecord(record, {
        timeoutMs: args.timeoutMs,
        npmCache,
        pypiCache,
      });
      const prevEntry = prevCache.entries?.[name];
      const policy = applyStrikePolicy(prevEntry, result.status, MAX_STRIKES);
      return {
        slug,
        name,
        keep: policy.keep,
        status: result.status,
        reason: result.reason,
        record: result.status === "transient_error" && policy.keep ? record : result.sanitizedRecord,
        strikes: policy.strikes,
      };
    },
  );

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
      console.log(`  DROP ${item.name} (${item.reason})`);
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
    keptItems.push({ slug: item.slug, status: item.status, name: item.name, record: enriched });
  }

  const prevKeptCount = Number(prevCache.kept_count ?? 0);
  if (!args.force && isWipeoutDrop(prevKeptCount, keptItems.length, 20, 0.5)) {
    throw new Error(
      `Refusing to publish: kept server count dropped from ${prevKeptCount} to ${keptItems.length} (>50%). Pass --force to override.`,
    );
  }

  keptItems.sort((a, b) => {
    const rankA = STATUS_SORT_ORDER[a.status] ?? 99;
    const rankB = STATUS_SORT_ORDER[b.status] ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    return a.name.localeCompare(b.name);
  });

  const nextCache = {
    version: 1,
    generated_at: nowIso,
    kept_count: keptItems.length,
    entries: nextCacheEntries,
  };

  const stats = {
    upstream: candidates.length,
    active_inspected: candidates.length,
    skills: skillsEntries.length,
    kept: keptItems.length,
    dropped: droppedCounts,
  };

  const meta = writeStaticRegistry({
    outDir: args.out,
    records: [
      ...keptItems.map((item) => item.record),
      ...skillsEntries.map((skill) => ({
        server: {
          name: `o-hub/${toPluginSlug(skill.name)}`,
          title: skill.displayName || skill.name,
          description: skill.description ?? "",
          websiteUrl: skill.url,
          repository: { url: skill.url },
          remotes: [],
          packages: [],
          setup: "Skills / plugin repository",
          external_git: skill.url,
        },
        _meta: {
          [OFFICIAL_META_KEY]: {
            status: "active",
            publishedAt: nowIso,
          },
          [OHUB_META_KEY]: {
            status: "skills",
            reason: "skills_repo",
            checkedAt: nowIso,
          },
        },
      })),
    ],
    stats,
    healthCache: nextCache,
    generatedAt: nowIso,
    sourceRegistry: "https://github.com/lukagray-dev/O-Hub",
  });

  let marketplaceSummary = null;
  if (!args.skipMarketplace) {
    marketplaceSummary = writeMarketplaceCatalogs({
      repoRoot: args.repoRoot,
      keptRecords: keptItems,
      skillsEntries,
    });
  }

  fs.mkdirSync(path.dirname(args.cache), { recursive: true });
  fs.writeFileSync(args.cache, JSON.stringify(nextCache), "utf8");

  console.log(
    `Done: kept ${keptItems.length}/${candidates.length} MCP server(s) + ${skillsEntries.length} skill repo(s) across ${meta.page_count} page(s).` +
      (marketplaceSummary
        ? ` Marketplace: ${marketplaceSummary.mcpCount} MCP + ${marketplaceSummary.skillsCount} skill repos (${marketplaceSummary.total} total).`
        : ""),
  );
  if (Object.keys(droppedCounts).length > 0) {
    console.log("Dropped:", droppedCounts);
  }
}

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exit(1);
});
