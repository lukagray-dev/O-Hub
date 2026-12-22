# O-Hub

O-Hub is a lightweight, Git-backed marketplace catalog for [Operon](https://github.com/lukagray-dev/Operon) and other MCP-compatible AI agents.

It lists:
- **First-party local Rust MCP connectors** (standalone `<service>-mcp-bridge` repos with `.mcpb`/`.zip` releases and bundled `skills/`).
- **Third-party / community MCP servers** (external Git repos, remote HTTPS endpoints, or npm packages).
- **Standalone Agent Skills** (`SKILL.md` repos linked directly from `marketplace.json`).

See [docs/IDEA.md](docs/IDEA.md) for the vision and expansion roadmap.

## Add O-Hub in Operon

1. Open **Settings → Connectors → Add → Add a marketplace**.
2. Enter `lukagray-dev/O-Hub` (or `https://github.com/lukagray-dev/O-Hub`).
3. Save and open **Browse** to search and install connectors or skills.

## Naming Convention

First-party connector repositories use a trademark-safe descriptive format:
- **Repository & package ID:** `<service>-mcp-bridge` (e.g., `lukagray-dev/whatsapp-mcp-bridge`)
- **Display name:** `<Service> Bridge for AI Agents by Luka Gray`
- **Disclaimer:** Unofficial integrations must note *"Unofficial integration; not affiliated with or endorsed by `<Company>`."*

## Contributing

To submit a connector or skill repository, see [CONTRIBUTING.md](CONTRIBUTING.md).
