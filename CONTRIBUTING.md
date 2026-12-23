# Contributing to O-Hub

O-Hub is a **catalog-only** repository. Connectors and skills live in their own repositories and are surfaced through two paths:

1. **First-party connectors & curated plugins/skills** → [`.agents/plugins/marketplace.json`](.agents/plugins/marketplace.json)
2. **Filtered MCP Registry v0.1 overrides** → [`curation/`](curation/) (`allowlist.json`, `denylist.json`, `first-party.json`)

## Submitting a Plugin or Skill

1. Fork this repository and add an entry to the `plugins` array in `.agents/plugins/marketplace.json`.
2. Use one of the supported `source` formats:

### External Git repository (connector or skills-only plugin)

```json
{
  "name": "whatsapp-mcp-bridge",
  "description": "Unofficial integration; not affiliated with or endorsed by Meta. Local WhatsApp bridge for AI agents.",
  "interface": {
    "displayName": "WhatsApp Bridge for AI Agents by Luka Gray"
  },
  "source": {
    "source": "url",
    "url": "https://github.com/lukagray-dev/whatsapp-mcp-bridge"
  }
}
```

### Subdirectory inside an existing Git repository

```json
{
  "name": "example-skill",
  "description": "Short description of what this skill helps agents do.",
  "source": {
    "source": "git-subdir",
    "url": "https://github.com/owner/repo",
    "path": "skills/example-skill"
  }
}
```

## Curating the Filtered Registry

- **`curation/allowlist.json`**: Servers that should be kept even if automated probes cannot verify them (e.g. endpoints behind custom headers or temporary WAFs).
- **`curation/denylist.json`**: Servers to exclude immediately with a short `reason`.
- **`curation/first-party.json`**: First-party `<service>-mcp-bridge` `RegistryRecord` entries merged directly into the GitHub Pages v0.1 dataset.

## Plugin Requirements

- Target repositories (or `git-subdir` paths) should contain a `plugin.json` (or `.codex-plugin/plugin.json` / `.claude-plugin/plugin.json`) with optional `mcp.json` / `.mcp.json` and/or `skills/<name>/SKILL.md`.
- All Git URLs must use `https://` without embedded credentials, queries, or fragments.
- Include an unofficial/affiliation disclaimer for integrations wrapping third-party services, and do not use official vendor logos without permission.
- Pull requests are automatically checked by `.github/workflows/validate.yml` (`scripts/validate-marketplace.mjs --check-curation --check-remote` and `node --test tests/*.test.mjs`).
