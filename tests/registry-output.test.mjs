import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { resolveServerKey } from "../scripts/lib/filters.mjs";
import { writeMarketplaceCatalogs } from "../scripts/lib/marketplace-output.mjs";
import { writeStaticRegistry } from "../scripts/lib/registry-output.mjs";

test("writeStaticRegistry emits paginated v0.1 files, search index, and SHA-256 server records", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ohub-out-"));
  try {
    const records = Array.from({ length: 5 }, (_, i) => ({
      server: {
        name: `io.example/server-${i}`,
        title: `Server ${i}`,
        description: `Description for server ${i}`,
        remotes: [],
        packages: [{ registryType: "npm", identifier: `example-mcp-${i}`, version: "1.0.0" }],
      },
      _meta: {
        "io.modelcontextprotocol.registry/official": { status: "active" },
        "io.o-hub/health": { status: "package_verified", checkedAt: "2026-12-23T00:00:00Z" },
      },
    }));

    const meta = writeStaticRegistry({
      outDir: tmpDir,
      records,
      stats: { upstream: 10, kept: 5, dropped: { http_404: 5 } },
      healthCache: { version: 1, kept_count: 5, entries: {} },
      generatedAt: "2026-12-23T00:00:00Z",
      pageSize: 2,
    });

    assert.equal(meta.format, "o-hub-registry/v1");
    assert.equal(meta.total_servers, 5);
    assert.equal(meta.page_count, 3);

    const page0 = JSON.parse(fs.readFileSync(path.join(tmpDir, "v0.1/pages/0.json"), "utf8"));
    const page2 = JSON.parse(fs.readFileSync(path.join(tmpDir, "v0.1/pages/2.json"), "utf8"));
    assert.equal(page0.servers.length, 2);
    assert.equal(page0.metadata.nextCursor, "1");
    assert.equal(page2.servers.length, 1);
    assert.equal(page2.metadata.nextCursor, null);

    const searchIndex = JSON.parse(fs.readFileSync(path.join(tmpDir, "v0.1/search-index.json"), "utf8"));
    assert.equal(searchIndex.length, 5);
    assert.equal(searchIndex[0].n, "io.example/server-0");
    assert.equal(searchIndex[0].k, resolveServerKey("io.example/server-0"));

    const serverFile = JSON.parse(
      fs.readFileSync(path.join(tmpDir, `v0.1/servers/${resolveServerKey("io.example/server-3")}.json`), "utf8"),
    );
    assert.equal(serverFile.server.name, "io.example/server-3");
    assert.equal(serverFile._meta["io.o-hub/health"].status, "package_verified");
    assert.equal(fs.existsSync(path.join(tmpDir, "index.html")), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("writeMarketplaceCatalogs emits Codex, Claude, and portable plugin manifests", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ohub-mkt-"));
  try {
    const summary = writeMarketplaceCatalogs({
      repoRoot: tmpDir,
      keptRecords: [
        {
          slug: "linear",
          record: {
            server: {
              name: "app.linear/linear",
              title: "Linear",
              description: "Official Linear MCP",
              remotes: [{ type: "streamable-http", url: "https://mcp.linear.app/mcp" }],
              packages: [],
            },
          },
        },
        {
          slug: "shadcn",
          record: {
            server: {
              name: "com.shadcn/mcp",
              title: "shadcn/ui",
              description: "shadcn CLI MCP",
              remotes: [],
              packages: [
                {
                  registryType: "npm",
                  identifier: "shadcn",
                  version: "4.24.1",
                  packageArguments: [{ type: "positional", value: "mcp" }],
                },
              ],
            },
          },
        },
      ],
      skillsEntries: [
        {
          name: "anthropic-skills",
          displayName: "Anthropic Agent Skills",
          description: "Official Anthropic skills",
          url: "https://github.com/anthropics/skills",
        },
      ],
    });

    assert.equal(summary.mcpCount, 2);
    assert.equal(summary.skillsCount, 1);
    assert.equal(summary.total, 3);

    const codex = JSON.parse(fs.readFileSync(path.join(tmpDir, ".agents/plugins/marketplace.json"), "utf8"));
    const claude = JSON.parse(fs.readFileSync(path.join(tmpDir, ".claude-plugin/marketplace.json"), "utf8"));
    assert.equal(codex.plugins.length, 3);
    assert.equal(claude.plugins.length, 3);
    assert.deepEqual(codex.plugins[0].source, { source: "local", path: "./plugins/linear" });
    assert.equal(claude.plugins[0].source, "./plugins/linear");

    const linearMcp = JSON.parse(fs.readFileSync(path.join(tmpDir, "plugins/linear/.mcp.json"), "utf8"));
    assert.equal(linearMcp.mcpServers.linear.type, "http");
    assert.equal(linearMcp.mcpServers.linear.url, "https://mcp.linear.app/mcp");

    const shadcnMcp = JSON.parse(fs.readFileSync(path.join(tmpDir, "plugins/shadcn/.mcp.json"), "utf8"));
    assert.deepEqual(shadcnMcp.mcpServers.shadcn.args, ["-y", "shadcn@4.24.1", "mcp"]);
    assert.equal(
      fs.existsSync(path.join(tmpDir, "plugins/linear/.claude-plugin/plugin.json")),
      true,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
