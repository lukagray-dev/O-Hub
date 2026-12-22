# O-Hub: Master Vision Document

O-Hub is Operon's standalone, Git-backed marketplace catalog for **free, fast, local, Rust** MCP connectors, community/third-party MCP servers, and skills. It aims to provide free local alternatives to popular paid or cloud-hosted MCP servers—delivering lower latency, local-first privacy, and token-efficient outputs—by keeping **`O-Hub`** as a lightweight catalog repository linking independent connector and skill repositories, while the main **Operon** repository stays focused on the core engine, bridge, UI, and host shells.

## **Product Lineup**

| Package Type | Form Factor | Core Capabilities & Role |
| :--- | :--- | :--- |
| **MCP Connectors** | **Local MCP Servers** | Give `Operon Work` tools it can load on demand. Connectors run as local processes over `stdio`. Messaging connectors can also deliver incoming messages and send replies through Operon's inbound connector protocol. |
| **Skills** | **`SKILL.md` Packages** | Give Operon reusable instructions for a specific workflow. A skill can include supporting files and explain how to use a connector when the workflow requires one. |
| **Marketplace** | **Git Catalog** | Gives users one source to browse first-party and third-party/community connectors and skills. Each listing describes what the package does, which platforms it supports, and how to set it up. |

## **Core Technical Decisions**

### Separate-Repo Layout & Naming Convention

**O-Hub** lives in its own lightweight repository, separate from the **Operon** repository. It holds only the marketplace manifest, docs, and optional first-party independent skills—**each MCP connector lives in its own standalone repository** (e.g., `o-whatsapp`) with independent releases, `.mcpb`/`.zip` bundles, and `skills/` so other AI agents (Claude Code, Codex, Cursor, etc.) can use them directly without cloning a monorepo.

All first-party connector repositories use a trademark-safe descriptive naming pattern (`<service>-mcp-bridge`) so any MCP-compatible AI agent can discover and use them clearly as unofficial third-party bridges:

* **Published display name:** `<Service> Bridge for AI Agents by Luka Gray` (or `<Service> Connector for AI Agents by Luka Gray`, e.g., *WhatsApp Bridge for AI Agents by Luka Gray*)
* **Repository & package ID:** `<service>-mcp-bridge` (e.g., `lukagray-dev/whatsapp-mcp-bridge`)
* **Disclaimer & assets:** Include *"Unofficial integration; not affiliated with or endorsed by `<Company>`."* in published listings and docs, and avoid using official vendor logos without permission.

```text
O-Hub/                                 # Lightweight marketplace catalog repo (separate from Operon)
    .agents/plugins/marketplace.json   # Catalog linking first-party & community MCP/skill repos
    skills/                            # Optional first-party independent SKILL.md packages
    docs/
        IDEA.md                        # Master vision document

whatsapp-mcp-bridge/                   # Standalone connector repo (one repo per connector)
    manifest.json                      # MCP Bundle manifest for .mcpb/.zip releases
    docs/                              # Connector documentation
    skills/                            # Connector-specific SKILL.md packages
```

### Local Runtime & Versioned Releases

* **Local MCP Runtime:** Prefer **Rust** for new connectors where it fits. Publish prebuilt platform binaries packaged as **MCP Bundles (`.mcpb` or `.zip`)** with `manifest.json`, the binary, and bundled `skills/` so users can run a connector without installing a development toolchain. Users still supply their own account, OAuth token, or API key where a target service requires one.
* **Official vs. Unofficial APIs:** Prefer official APIs where available for stability. Session-based or unofficial connectors (such as WhatsApp or Instagram) should clearly document account pairing, rate-limit, and maintenance tradeoffs.
* **Release Downloads:** Each connector repository publishes its own versioned packages and checksums through GitHub Releases using standard repo tags (e.g., `v0.1.0`). O-Hub's `marketplace.json` links directly to the connector repository or release entry and explains any setup it requires.
* **Operon Integration:** Users can add the O-Hub Git repository as a marketplace in **Settings → Connectors**. Operon already supports importing `.mcpb`/`.zip` MCP Bundles, portable plugin ZIPs (including skills-only plugins), npm packages (`node_modules/<pkg>/skills/`), Git/local marketplace plugin `skills/`, and HTTPS `/.well-known/agent-skills/index.json` (v0.2.0) / `/.well-known/skills/index.json` discovery with SHA-256 verification. Skills are exposed to Work sessions and subagents through progressive disclosure (`=== AVAILABLE SKILLS ===`) and read-only `fs_tools`.

### MCP Transport & Tool Results

* **Standard MCP:** Use JSON-RPC for MCP transport. Return plain text for short results, Markdown for readable content such as chat transcripts, and TOON for repetitive tabular results where it measurably reduces token usage. Preserve structured MCP results where a tool exposes a machine-readable contract.
* **Optional Inbound Events:** Connectors with a live message source can use Operon's `io.operon/inbound` capability and emit `notifications/operon/message` on the listener connection. They expose `operon_reply` to send a response to the originating conversation. Operon checks the sender allowlist, deduplicates messages, and resumes the conversation's Work session.

## **First Connector: O-WhatsApp**

Build the first connector (`whatsapp-mcp-bridge`) from **Wasche**, a Rust WhatsApp MCP server. Keep its local account pairing and on-demand chat tools, add Operon's inbound event and reply support, and improve the model-facing output for common chat tools. Preserve Wasche's Apache 2.0 license and required notices, and mark modified files.

The first milestone is a Windows `stdio` release that a user can download from O-Hub, add to Operon, and pair with their phone. A message from an allowed sender should start or resume the right Work session, and the reply should arrive in the same WhatsApp conversation.

## **Expansion Roadmap**

| Tier | Category | Planned Connectors |
| :--- | :--- | :--- |
| **Tier 1** | Messaging & Inbound (`io.operon/inbound`) | `O-WhatsApp` *(first milestone)*, `O-Telegram`, `O-Slack`, `O-Discord`, `O-Mail` (IMAP/SMTP + optional Gmail API), `O-Signal`, `O-iMessage`, `O-Teams`, `O-GoogleChat`, `O-Mattermost`, `O-Nextcloud` |
| **Tier 2** | Local-First Productivity | `O-Obsidian` |
| **Tier 3** | Developer, Web & Data | `O-Fetch` (local URL → Markdown), `O-Search` (local/BYO web search), `O-DB` (SQLite / Postgres), `O-Docker`, `O-YouTube` (transcripts), `O-Sentry`, `O-A2A`, `O-MQTT`, `O-HomeAssistant`, `O-Voice` (Twilio / Plivo / Telnyx) |
| **Tier 4** | Regional, Niche & Decentralized Messaging | `O-LINE`, `O-Matrix`, `O-Feishu` (Lark), `O-IRC`, `O-QQ`, `O-Nostr`, `O-WeChat`, `O-WeCom`, `O-DingTalk`, `O-OneBot`, `O-VK` |
| **Tier 5** | Social & Creator | `O-Instagram`, `O-X`, `O-LinkedIn` *(higher API/ToS maintenance; build after Tiers 1–4)* |

> **Reuse, don't rebuild:** Services that already provide free, official, vendor-hosted remote MCP servers (such as **Notion**, **Linear**, **Jira**, **GitHub**, **Figma**, **Airtable**, **Google Drive**, and **Google Calendar**) are linked directly in the catalog rather than rebuilt in Rust. (`O-Slack` remains planned specifically for local `io.operon/inbound` support.)
>
> **Third-party MCPs & Skills:** Community/third-party MCP servers and general-purpose skills are linked directly to their upstream repositories, remote HTTPS endpoints, or marketplaces in `marketplace.json` rather than copied into `O-Hub`. Connector-specific skills live inside each standalone connector repository's `skills/` directory, while `O-Hub/skills/` is reserved for first-party independent skills authored later.
