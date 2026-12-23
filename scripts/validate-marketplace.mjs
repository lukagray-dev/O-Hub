import fs from "node:fs";
import path from "node:path";

const CODEX_MARKETPLACE_PATH = ".agents/plugins/marketplace.json";
const CLAUDE_MARKETPLACE_PATH = ".claude-plugin/marketplace.json";
const PLUGIN_MANIFEST_CANDIDATES = [
  "plugin.json",
  ".codex-plugin/plugin.json",
  ".claude-plugin/plugin.json",
];

function isSafeRelativePluginPath(raw) {
  if (typeof raw !== "string" || !raw.trim()) return false;
  if (raw.startsWith("/") || raw.includes("\\") || raw.includes(":")) return false;
  return !raw.split("/").includes("..");
}

function validateMarketplace(filePath) {
  const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (typeof data.name !== "string" || !data.name.trim()) {
    throw new Error(`${filePath} must have a non-empty string "name"`);
  }
  if (!Array.isArray(data.plugins)) {
    throw new Error(`${filePath} must have a "plugins" array`);
  }
  if (data.plugins.length > 512) {
    throw new Error(`${filePath} exceeds 512 plugin entries`);
  }

  const seen = new Set();
  for (const [i, plugin] of data.plugins.entries()) {
    if (!plugin || typeof plugin.name !== "string" || !plugin.name.trim()) {
      throw new Error(`${filePath} plugins[${i}] is missing a valid "name"`);
    }
    if (seen.has(plugin.name)) {
      throw new Error(`${filePath} duplicate plugin name: ${plugin.name}`);
    }
    seen.add(plugin.name);

    const src = plugin.source;
    if (typeof src === "string") {
      if (!isSafeRelativePluginPath(src)) {
        throw new Error(`${filePath} plugins[${i}] (${plugin.name}) has an invalid local path`);
      }
      continue;
    }
    if (!src || typeof src !== "object") {
      throw new Error(`${filePath} plugins[${i}] (${plugin.name}) must have a valid "source"`);
    }
    if (src.source === "local") {
      if (!isSafeRelativePluginPath(src.path)) {
        throw new Error(`${filePath} plugins[${i}] (${plugin.name}) has an invalid local "path"`);
      }
    } else if (src.source === "url" || src.source === "git-subdir") {
      const u = new URL(src.url);
      if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) {
        throw new Error(`${filePath} plugins[${i}] (${plugin.name}) must use a clean https:// Git URL`);
      }
      if (src.source === "git-subdir" && !isSafeRelativePluginPath(src.path)) {
        throw new Error(`${filePath} plugins[${i}] (${plugin.name}) has an invalid git-subdir "path"`);
      }
    } else if (typeof src.package !== "string" || !src.package.trim()) {
      throw new Error(
        `${filePath} plugins[${i}] (${plugin.name}) must declare source "local", "url", "git-subdir", or "package"`,
      );
    }
  }
  return data;
}

function validateCuration(curationDir) {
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

  const curatedPath = path.join(curationDir, "curated.json");
  let curatedCount = 0;
  if (fs.existsSync(curatedPath)) {
    const curated = JSON.parse(fs.readFileSync(curatedPath, "utf8"));
    if (!Array.isArray(curated.entries)) {
      throw new Error('curation/curated.json must have an "entries" array');
    }
    const seenSlugs = new Set();
    for (const [i, entry] of curated.entries.entries()) {
      if (typeof entry?.name !== "string" || !entry.name.trim()) {
        throw new Error(`curation/curated.json entries[${i}] must have a "name"`);
      }
      if (typeof entry?.slug !== "string" || !/^[a-z0-9][a-z0-9_-]*$/.test(entry.slug)) {
        throw new Error(`curation/curated.json entries[${i}] (${entry.name}) must have a valid lowercase "slug"`);
      }
      if (seenSlugs.has(entry.slug)) {
        throw new Error(`curation/curated.json duplicate slug: ${entry.slug}`);
      }
      seenSlugs.add(entry.slug);
      if (entry.skipProbe !== undefined && typeof entry.skipProbe !== "boolean") {
        throw new Error(`curation/curated.json entries[${i}] (${entry.name}) skipProbe must be a boolean`);
      }
      const hasRemotes = Array.isArray(entry.remotes) && entry.remotes.length > 0;
      const hasPackages = Array.isArray(entry.packages) && entry.packages.length > 0;
      if (!hasRemotes && !hasPackages) {
        throw new Error(`curation/curated.json entries[${i}] (${entry.name}) must declare remotes or packages`);
      }
    }
    curatedCount = curated.entries.length;
  }

  const skillsPath = path.join(curationDir, "skills.json");
  let skillsCount = 0;
  if (fs.existsSync(skillsPath)) {
    const skills = JSON.parse(fs.readFileSync(skillsPath, "utf8"));
    if (!Array.isArray(skills.entries)) {
      throw new Error('curation/skills.json must have an "entries" array');
    }
    const seenSkillNames = new Set();
    for (const [i, entry] of skills.entries.entries()) {
      if (typeof entry?.name !== "string" || !entry.name.trim()) {
        throw new Error(`curation/skills.json entries[${i}] must have a "name"`);
      }
      if (seenSkillNames.has(entry.name)) {
        throw new Error(`curation/skills.json duplicate name: ${entry.name}`);
      }
      seenSkillNames.add(entry.name);
      const u = new URL(entry.url);
      if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) {
        throw new Error(`curation/skills.json entries[${i}] (${entry.name}) must use a clean https:// URL`);
      }
      if (entry.path !== undefined && !isSafeRelativePluginPath(entry.path)) {
        throw new Error(`curation/skills.json entries[${i}] (${entry.name}) has an invalid "path"`);
      }
    }
    skillsCount = skills.entries.length;
  }

  if (firstParty.records.length + curatedCount + skillsCount > 512) {
    throw new Error("Total curated entries (first-party + curated + skills) exceed 512.");
  }

  return {
    firstParty: firstParty.records.length,
    curated: curatedCount,
    skills: skillsCount,
  };
}

async function checkGithubPluginExists(plugin) {
  const src = plugin.source;
  if (!src || typeof src !== "object" || (src.source !== "url" && src.source !== "git-subdir")) return;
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
    // Allow skill-only repos that ship a root skills/ directory without plugin.json.
    const skillsRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/contents/${prefix}skills?ref=${encodeURIComponent(branch)}`,
      { headers },
    );
    if (!skillsRes.ok) {
      throw new Error(`${plugin.name}: no plugin.json or skills/ directory found in ${owner}/${repo} (${prefix || "/"})`);
    }
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const codexData = validateMarketplace(CODEX_MARKETPLACE_PATH);
  console.log(`OK: ${codexData.plugins.length} plugin entries valid in ${CODEX_MARKETPLACE_PATH}.`);

  if (fs.existsSync(CLAUDE_MARKETPLACE_PATH)) {
    const claudeData = validateMarketplace(CLAUDE_MARKETPLACE_PATH);
    console.log(`OK: ${claudeData.plugins.length} plugin entries valid in ${CLAUDE_MARKETPLACE_PATH}.`);
  }

  if (args.has("--check-curation")) {
    const counts = validateCuration("curation");
    console.log(
      `OK: curation valid (first-party=${counts.firstParty}, curated=${counts.curated}, skills=${counts.skills}).`,
    );
  }

  if (args.has("--check-remote")) {
    for (const plugin of codexData.plugins) {
      await checkGithubPluginExists(plugin);
    }
    console.log("OK: remote plugin repository checks passed.");
  }
}

main().catch((err) => {
  console.error(err?.message || String(err));
  process.exit(1);
});
