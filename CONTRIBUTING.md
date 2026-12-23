# Contributing to O-Hub

O-Hub is a **curated, catalog-only** repository (`<= 512` total entries). Edit the files under [`curation/`](curation/) rather than editing generated files under `plugins/`, `.agents/plugins/marketplace.json`, or `.claude-plugin/marketplace.json` directly:

- **`curation/first-party.json`** — First-party `<service>-mcp-bridge` `RegistryRecord` entries.
- **`curation/curated.json`** — Popular official vendor remote MCPs and verified community npm/PyPI MCP servers (set optional `"skipProbe": true` on an entry only if a legitimate WAF blocks automated CI probes).
- **`curation/skills.json`** — Popular Agent Skills and plugin GitHub repositories.

The `sync-registry.yml` workflow health-checks every entry and regenerates:
1. `.agents/plugins/marketplace.json` (Codex + Operon Git marketplace)
2. `.claude-plugin/marketplace.json` (Claude Code)
3. `plugins/<slug>/` portable manifests (`plugin.json`, `.claude-plugin/plugin.json`, `.mcp.json`)
4. GitHub Pages `v0.1/` static Registry index (Operon desktop & mobile + Registry v0.1 clients)

## Entry Requirements

- Remote MCP URLs must use `https://` without embedded credentials, fragments, or template placeholders (unless `"skipProbe": true` is explicitly approved).
- Git repositories in `curation/skills.json` must use clean `https://` URLs and contain a `plugin.json` (`.codex-plugin/` / `.claude-plugin/`) or a `skills/` directory.
- Include an unofficial/affiliation disclaimer for integrations wrapping third-party services, and do not use official vendor logos without permission.
- Pull requests are validated by `.github/workflows/validate.yml` (`node scripts/validate-marketplace.mjs --check-curation` and `node --test tests/*.test.mjs`).
