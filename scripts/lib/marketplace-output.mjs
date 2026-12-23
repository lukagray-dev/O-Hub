import fs from "node:fs";
import path from "node:path";

export const MAX_MARKETPLACE_ENTRIES = 512;

/** Derive a safe, stable lowercase directory slug for generated plugin bundles. */
export function toPluginSlug(raw) {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "plugin";
}

function writeJsonPretty(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function buildMcpServersConfig(slug, server) {
  const remotes = Array.isArray(server.remotes) ? server.remotes : [];
  const packages = Array.isArray(server.packages) ? server.packages : [];

  if (remotes.length > 0) {
    const primary = remotes[0];
    return {
      mcpServers: {
        [slug]: {
          type: "http",
          url: primary.url,
        },
      },
    };
  }

  const npmPkg = packages.find((p) => String(p?.registryType ?? "").toLowerCase() === "npm");
  if (npmPkg) {
    const spec = npmPkg.version ? `${npmPkg.identifier}@${npmPkg.version}` : npmPkg.identifier;
    const args = ["-y", spec];
    for (const arg of npmPkg.packageArguments ?? []) {
      if (arg?.type === "positional" && typeof arg.value === "string") args.push(arg.value);
      else if (arg?.type === "named" && typeof arg.name === "string") {
        args.push(arg.name);
        if (typeof arg.value === "string") args.push(arg.value);
      }
    }
    return {
      mcpServers: {
        [slug]: {
          command: "npx",
          args,
        },
      },
    };
  }

  return null;
}

/**
 * Emit portable plugin manifests (`plugins/<slug>/`) plus both
 * `.agents/plugins/marketplace.json` (Codex + Operon) and
 * `.claude-plugin/marketplace.json` (Claude Code + Operon).
 */
export function writeMarketplaceCatalogs({
  repoRoot,
  keptRecords,
  skillsEntries = [],
  marketplaceName = "o-hub",
}) {
  const pluginsRoot = path.join(repoRoot, "plugins");
  fs.rmSync(pluginsRoot, { recursive: true, force: true });
  fs.mkdirSync(pluginsRoot, { recursive: true });

  const codexPlugins = [];
  const claudePlugins = [];
  const usedNames = new Set();
  let mcpCount = 0;

  for (const item of keptRecords) {
    if (codexPlugins.length >= MAX_MARKETPLACE_ENTRIES) break;
    const server = item.record.server;
    const baseSlug = toPluginSlug(item.slug ?? server.name.split("/").pop() ?? server.name);
    let slug = baseSlug;
    for (let suffix = 2; usedNames.has(slug); suffix++) {
      slug = `${baseSlug}-${suffix}`;
    }
    usedNames.add(slug);

    const mcpConfig = buildMcpServersConfig(slug, server);
    if (!mcpConfig) continue;

    const pluginDir = path.join(pluginsRoot, slug);
    const displayName = server.title || server.name;
    const description = server.description || "";
    const manifest = {
      name: slug,
      description,
      ...(server.version ? { version: server.version } : {}),
      ...(server.websiteUrl ? { homepage: server.websiteUrl } : {}),
      ...(server.repository?.url ? { repository: server.repository.url } : {}),
      interface: { displayName },
      mcpServers: ".mcp.json",
    };

    writeJsonPretty(path.join(pluginDir, "plugin.json"), manifest);
    writeJsonPretty(path.join(pluginDir, ".claude-plugin", "plugin.json"), {
      name: slug,
      description,
      ...(server.version ? { version: server.version } : {}),
      ...(server.websiteUrl ? { homepage: server.websiteUrl } : {}),
      ...(server.repository?.url ? { repository: server.repository.url } : {}),
      mcpServers: "./.mcp.json",
    });
    writeJsonPretty(path.join(pluginDir, ".mcp.json"), mcpConfig);

    codexPlugins.push({
      name: slug,
      description,
      interface: { displayName },
      source: {
        source: "local",
        path: `./plugins/${slug}`,
      },
    });
    claudePlugins.push({
      name: slug,
      description,
      source: `./plugins/${slug}`,
    });
    mcpCount++;
  }

  for (const skill of skillsEntries) {
    if (codexPlugins.length >= MAX_MARKETPLACE_ENTRIES) break;
    const baseSlug = toPluginSlug(skill.name);
    let slug = baseSlug;
    for (let suffix = 2; usedNames.has(slug); suffix++) {
      slug = `${baseSlug}-${suffix}`;
    }
    usedNames.add(slug);

    const source =
      skill.path && typeof skill.path === "string"
        ? { source: "git-subdir", url: skill.url, path: skill.path }
        : { source: "url", url: skill.url };

    codexPlugins.push({
      name: slug,
      description: skill.description || "",
      interface: { displayName: skill.displayName || skill.name },
      source,
    });
    claudePlugins.push({
      name: slug,
      description: skill.description || "",
      source,
    });
  }

  writeJsonPretty(path.join(repoRoot, ".agents", "plugins", "marketplace.json"), {
    name: marketplaceName,
    plugins: codexPlugins,
  });
  writeJsonPretty(path.join(repoRoot, ".claude-plugin", "marketplace.json"), {
    name: marketplaceName,
    owner: {
      name: "Luka Gray",
      url: "https://github.com/lukagray-dev",
    },
    description:
      "Curated, health-checked catalog of first-party and popular official/community MCP servers and Agent Skills.",
    plugins: claudePlugins,
  });

  return {
    total: codexPlugins.length,
    mcpCount,
    skillsCount: codexPlugins.length - mcpCount,
    pluginsWritten: mcpCount,
  };
}
