# O-Hub

O-Hub is a lightweight, Git-backed marketplace catalog and health-checked MCP Registry mirror for [Operon](https://github.com/lukagray-dev/Operon) and other MCP-compatible AI agents.

It publishes **two standard outputs**:
- **Filtered MCP Registry v0.1 (GitHub Pages):** Daily health-checked snapshot of the official MCP Registry (dropping retired hosts, dead `404`/`5xx` endpoints, broken npm/PyPI packages, and non-MCP pages while retaining OAuth-gated `401`/`403` endpoints and first-party servers).
  - Manifest: `https://lukagray-dev.github.io/O-Hub/v0.1/meta.json`
  - First page: `https://lukagray-dev.github.io/O-Hub/v0.1/pages/0.json`
  - Search index: `https://lukagray-dev.github.io/O-Hub/v0.1/search-index.json`
- **Portable Plugin & Skills Catalog (`.agents/plugins/marketplace.json`):** Curated list of:
  - **First-party local Rust MCP connectors** (standalone `<service>-mcp-bridge` repos with `.mcpb`/`.zip` releases and bundled `skills/`).
  - **Featured third-party plugins & standalone Agent Skills** (`SKILL.md` repos linked directly from `marketplace.json`).

See [docs/IDEA.md](docs/IDEA.md) for the vision and expansion roadmap.

## Add O-Hub in Operon

1. Operon defaults **Settings → Connectors → Browse** to O-Hub once GitHub Pages is deployed (the Official MCP Registry remains selectable in the source picker).
2. To add O-Hub's plugin & skills catalog manually, open **Settings → Connectors → Add → Add a marketplace** and enter `lukagray-dev/O-Hub`.

## Enable GitHub Pages (one-time repo setup)

In GitHub repository **Settings → Pages → Build and deployment**, set **Source** to **GitHub Actions**. Then run the **Sync & Deploy Filtered MCP Registry** workflow (`sync-registry.yml`).

## Naming Convention

First-party connector repositories use a trademark-safe descriptive format:
- **Repository & package ID:** `<service>-mcp-bridge` (e.g., `lukagray-dev/whatsapp-mcp-bridge`)
- **Display name:** `<Service> Bridge for AI Agents by Luka Gray`
- **Disclaimer:** Unofficial integrations must note *"Unofficial integration; not affiliated with or endorsed by `<Company>`."*

## Contributing

To submit a plugin, skill repository, or registry curation override (`curation/allowlist.json`, `curation/denylist.json`, `curation/first-party.json`), see [CONTRIBUTING.md](CONTRIBUTING.md).
