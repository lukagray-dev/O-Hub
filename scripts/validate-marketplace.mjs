import fs from "node:fs";
import path from "node:path";

const MARKETPLACE_PATH = ".agents/plugins/marketplace.json";
const PLUGIN_MANIFEST_CANDIDATES = [
  "plugin.json",
  ".codex-plugin/plugin.json",
  ".claude-plugin/plugin.json",
];

function validateMarketplace(filePath) {
  const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (typeof data.name !== "string" || !data.name.trim()) {
    throw new Error('marketplace.json must have a non-empty string "name"');
  }
  if (!Array.isArray(data.plugins)) {
    throw new Error('marketplace.json must have a "plugins" array');
  }
  if (data.plugins.length > 512) {
    throw new Error("marketplace.json exceeds 512 plugin entries");
  }

  const seen = new Set();
  for (const [i, plugin] of data.plugins.entries()) {
    if (!plugin || typeof plugin.name !== "string" || !plugin.name.trim()) {
      throw new Error(`plugins[${i}] is missing a valid "name"`);
    }
    if (seen.has(plugin.name)) {
      throw new Error(`Duplicate plugin name: ${plugin.name}`);
    }
    seen.add(plugin.name);

    const src = plugin.source;
    if (!src || typeof src !== "object") {
      throw new Error(`plugins[${i}] (${plugin.name}) must have a valid "source" object`);
    }
    if (src.source === "url" || src.source === "git-subdir") {
      const u = new URL(src.url);
      if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) {
        throw new Error(`plugins[${i}] (${plugin.name}) must use a clean https:// Git URL`);
      }
      if (
        src.source === "git-subdir" &&
        (typeof src.path !== "string" || !src.path.trim() || src.path.includes(".."))
      ) {
        throw new Error(`plugins[${i}] (${plugin.name}) has an invalid git-subdir "path"`);
      }
    } else if (typeof src.package !== "string" || !src.package.trim()) {
      throw new Error(`plugins[${i}] (${plugin.name}) must declare source "url", "git-subdir", or "package"`);
    }
  }
  return data;
}

function validateCuration(curationDir) {
  const allowlist = JSON.parse(fs.readFileSync(path.join(curationDir, "allowlist.json"), "utf8"));
  if (!Array.isArray(allowlist.servers) || allowlist.servers.some((s) => typeof s !== "string" || !s.trim())) {
    throw new Error('curation/allowlist.json must have a "servers" array of non-empty strings');
  }

  const denylist = JSON.parse(fs.readFileSync(path.join(curationDir, "denylist.json"), "utf8"));
  if (
    !Array.isArray(denylist.servers) ||
    denylist.servers.some((item) =>
      typeof item === "string" ? !item.trim() : typeof item?.name !== "string" || !item.name.trim(),
    )
  ) {
    throw new Error('curation/denylist.json must have a "servers" array of names or { name, reason } objects');
  }

  const firstParty = JSON.parse(fs.readFileSync(path.join(curationDir, "first-party.json"), "utf8"));
  if (!Array.isArray(firstParty.records)) {
    throw new Error('curation/first-party.json must have a "records" array');
  }
  const seen = new Set();
  for (const [i, rec] of firstParty.records.entries()) {
    const name = rec?.server?.name;
    if (typeof name !== "string" || !name.trim()) {
      throw new Error(`curation/first-party.json records[${i}] must have server.name`);
    }
    if (typeof rec?.server?.description !== "string") {
      throw new Error(`curation/first-party.json records[${i}] (${name}) must have server.description`);
    }
    if (seen.has(name)) {
      throw new Error(`curation/first-party.json duplicate server name: ${name}`);
    }
    seen.add(name);
  }
  return {
    allowlist: allowlist.servers.length,
    denylist: denylist.servers.length,
    firstParty: firstParty.records.length,
  };
}

async function checkGithubPluginExists(plugin) {
  const src = plugin.source;
  if (src?.source !== "url" && src?.source !== "git-subdir") return;
  const parsed = new URL(src.url);
  if (parsed.hostname !== "github.com") return;
  const parts = parsed.pathname.replace(/\.git$/, "").split("/").filter(Boolean);
  if (parts.length !== 2) return;
  const [owner, repo] = parts;
  const headers = {
    accept: "application/vnd.github+json",
    "user-agent": "O-Hub-Validator/1.0",
  };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  const repoRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers });
  if (!repoRes.ok) {
    throw new Error(`${plugin.name}: GitHub repo ${owner}/${repo} returned HTTP ${repoRes.status}`);
  }
  const repoInfo = await repoRes.json();
  const branch = src.ref || repoInfo.default_branch || "main";
  const prefix = src.source === "git-subdir" ? `${src.path.replace(/^\/|\/$/g, "")}/` : "";
  let foundManifest = false;
  for (const candidate of PLUGIN_MANIFEST_CANDIDATES) {
    const fileRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/contents/${prefix}${candidate}?ref=${encodeURIComponent(branch)}`,
      { headers },
    );
    if (fileRes.ok) {
      foundManifest = true;
      break;
    }
  }
  if (!foundManifest) {
    throw new Error(`${plugin.name}: no plugin.json found in ${owner}/${repo} (${prefix || "/"})`);
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const data = validateMarketplace(MARKETPLACE_PATH);
  console.log(`OK: ${data.plugins.length} plugin entries valid in ${MARKETPLACE_PATH}.`);

  if (args.has("--check-curation")) {
    const counts = validateCuration("curation");
    console.log(
      `OK: curation files valid (allowlist=${counts.allowlist}, denylist=${counts.denylist}, first-party=${counts.firstParty}).`,
    );
  }

  if (args.has("--check-remote")) {
    for (const plugin of data.plugins) {
      await checkGithubPluginExists(plugin);
    }
    console.log("OK: remote plugin repository checks passed.");
  }
}

main().catch((err) => {
  console.error(err?.message || String(err));
  process.exit(1);
});
