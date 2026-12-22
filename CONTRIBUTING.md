# Contributing to O-Hub

O-Hub is a **catalog-only** repository. Connectors and skills live in their own repositories and are linked from [`.agents/plugins/marketplace.json`](.agents/plugins/marketplace.json).

## Submitting a Listing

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

### npm package

```json
{
  "name": "example-mcp",
  "description": "Short description of the MCP server.",
  "source": {
    "package": "@scope/example-mcp"
  }
}
```

## Plugin Requirements

- Target repositories (or `git-subdir` paths) should contain a `plugin.json` (or `.codex-plugin/plugin.json` / `.claude-plugin/plugin.json`) with optional `mcp.json` / `.mcp.json` and/or `skills/<name>/SKILL.md`.
- All Git URLs must use `https://` without embedded credentials, queries, or fragments.
- Include an unofficial/affiliation disclaimer for integrations wrapping third-party services, and do not use official vendor logos without permission.
- Pull requests are automatically checked by `.github/workflows/validate.yml`.
