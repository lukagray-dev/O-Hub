# O-Hub

O-Hub is a **curated, health-checked marketplace catalog** (`<= 512` entries) for [Operon](https://github.com/lukagray-dev/Operon), **Claude Code**, **Codex**, and other MCP-compatible AI agents.

Instead of mirroring 20,000+ unvetted servers from the upstream registry, O-Hub tracks:
- **First-party local Rust MCP connectors** (`curation/first-party.json` — standalone `<service>-mcp-bridge` repos with `.mcpb`/`.zip` releases and bundled `skills/`).
- **Popular official vendor remotes & community MCP servers** (`curation/curated.json` — daily health-checked via real HTTP/MCP `initialize` probes and npm/PyPI checks).
- **Popular Agent Skills & plugin repositories** (`curation/skills.json` — Anthropic, OpenAI, Vercel, Cloudflare, Supabase, Remotion, Superpowers, etc.).

## Three Standard Outputs (from one curated list)

| Output | Consumers | Location |
| :--- | :--- | :--- |
| **Codex / portable marketplace** | **Codex**, **Operon** (Git marketplace) | `.agents/plugins/marketplace.json` (+ `plugins/<slug>/`) |
| **Claude Code marketplace** | **Claude Code** (`/plugin marketplace add`) | `.claude-plugin/marketplace.json` (+ `plugins/<slug>/`) |
| **Static MCP Registry v0.1** | **Operon** (default, desktop & mobile, one-click npm install), other Registry v0.1 clients | `https://lukagray-dev.github.io/O-Hub/v0.1/meta.json` |

## Add O-Hub

- **Operon:** Default in **Settings → Connectors → Browse** (the **Official MCP Registry** remains selectable for the full long-tail registry). Or add `lukagray-dev/O-Hub` under **Add → Add a marketplace**.
- **Claude Code:** `/plugin marketplace add lukagray-dev/O-Hub`
- **Codex:** Add `https://github.com/lukagray-dev/O-Hub` as a marketplace source.

## Enable GitHub Pages (one-time repo setup)

In GitHub repository **Settings → Pages → Build and deployment**, set **Source** to **GitHub Actions**. Then run the **Sync & Deploy Curated O-Hub Catalog** workflow (`sync-registry.yml`).

## Naming Convention

First-party connector repositories use a trademark-safe descriptive format:
- **Repository & package ID:** `<service>-mcp-bridge` (e.g., `lukagray-dev/whatsapp-mcp-bridge`)
- **Display name:** `<Service> Bridge for AI Agents by Luka Gray`
- **Disclaimer:** Unofficial integrations must note *"Unofficial integration; not affiliated with or endorsed by `<Company>`."*

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) to propose a connector, skill repository, or curation override.
