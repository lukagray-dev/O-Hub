import fs from "node:fs";
import path from "node:path";

import { resolveServerKey } from "./filters.mjs";

export const DEFAULT_PAGE_SIZE = 30;
export const UPSTREAM_REGISTRY_URL = "https://registry.modelcontextprotocol.io/v0.1/servers";

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data), "utf8");
}

function renderStatusHtml(meta) {
  const droppedRows = Object.entries(meta.stats?.dropped ?? {})
    .sort((a, b) => b[1] - a[1])
    .map(
      ([reason, count]) =>
        `<tr><td><code>${escapeHtml(reason)}</code></td><td>${Number(count)}</td></tr>`,
    )
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>O-Hub — Filtered MCP Registry</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 760px; margin: 2.5rem auto; padding: 0 1.25rem; line-height: 1.5; color: #18181b; }
    code { background: #f4f4f5; padding: 0.1rem 0.35rem; border-radius: 4px; font-size: 0.9em; }
    table { border-collapse: collapse; width: 100%; margin-top: 1rem; }
    th, td { border-bottom: 1px solid #e4e4e7; text-align: left; padding: 0.45rem 0.5rem; }
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 0.75rem; margin: 1.25rem 0; }
    .card { border: 1px solid #e4e4e7; border-radius: 8px; padding: 0.85rem; }
    .num { font-size: 1.6rem; font-weight: 600; }
    @media (prefers-color-scheme: dark) {
      body { background: #09090b; color: #f4f4f5; }
      code { background: #27272a; }
      th, td, .card { border-color: #27272a; }
    }
  </style>
</head>
<body>
  <h1>O-Hub Filtered MCP Registry</h1>
  <p>Health-checked static MCP Registry v0.1 snapshot for <a href="https://github.com/lukagray-dev/Operon">Operon</a> and other MCP-compatible agents.</p>
  <div class="cards">
    <div class="card"><div class="num">${Number(meta.total_servers)}</div><div>Kept servers</div></div>
    <div class="card"><div class="num">${Number(meta.stats?.upstream ?? 0)}</div><div>Upstream inspected</div></div>
    <div class="card"><div class="num">${Number(meta.page_count)}</div><div>Pages (${Number(meta.page_size)}/page)</div></div>
  </div>
  <p>Last updated: <code>${escapeHtml(meta.generated_at)}</code></p>
  <h2>Endpoints</h2>
  <ul>
    <li>Manifest: <a href="./v0.1/meta.json"><code>./v0.1/meta.json</code></a></li>
    <li>First page: <a href="./v0.1/pages/0.json"><code>./v0.1/pages/0.json</code></a></li>
    <li>Search index: <a href="./v0.1/search-index.json"><code>./v0.1/search-index.json</code></a></li>
    <li>Plugin &amp; skills catalog: <a href="https://github.com/lukagray-dev/O-Hub/blob/main/.agents/plugins/marketplace.json"><code>.agents/plugins/marketplace.json</code></a></li>
  </ul>
  ${droppedRows ? `<h2>Filtered Reasons</h2><table><thead><tr><th>Reason</th><th>Count</th></tr></thead><tbody>${droppedRows}</tbody></table>` : ""}
</body>
</html>
`;
}

/** Write the complete GitHub Pages static O-Hub Registry v0.1 layout. */
export function writeStaticRegistry({
  outDir,
  records,
  stats,
  healthCache,
  generatedAt = new Date().toISOString(),
  pageSize = DEFAULT_PAGE_SIZE,
  sourceRegistry = UPSTREAM_REGISTRY_URL,
}) {
  const v01Dir = path.join(outDir, "v0.1");
  const pagesDir = path.join(v01Dir, "pages");
  const serversDir = path.join(v01Dir, "servers");

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(pagesDir, { recursive: true });
  fs.mkdirSync(serversDir, { recursive: true });

  const searchIndex = [];
  const pageCount = Math.max(1, Math.ceil(records.length / pageSize));

  for (let page = 0; page < pageCount; page++) {
    const start = page * pageSize;
    const slice = records.slice(start, start + pageSize);
    const nextCursor = page + 1 < pageCount ? String(page + 1) : null;
    writeJson(path.join(pagesDir, `${page}.json`), {
      servers: slice,
      metadata: {
        nextCursor,
        count: slice.length,
        generatedAt,
      },
    });
    for (const record of slice) {
      const server = record.server;
      const key = resolveServerKey(server.name);
      writeJson(path.join(serversDir, `${key}.json`), record);
      searchIndex.push({
        k: key,
        n: server.name,
        t: server.title ?? "",
        d: String(server.description ?? "").slice(0, 240),
        p: page,
      });
    }
  }

  const meta = {
    format: "o-hub-registry/v1",
    version: 1,
    generated_at: generatedAt,
    source_registry: sourceRegistry,
    page_size: pageSize,
    total_servers: records.length,
    page_count: pageCount,
    pages_template: "pages/{page}.json",
    search_index: "search-index.json",
    latest_template: "servers/{key}.json",
    stats,
  };

  writeJson(path.join(v01Dir, "meta.json"), meta);
  writeJson(path.join(v01Dir, "search-index.json"), searchIndex);
  if (healthCache) {
    writeJson(path.join(v01Dir, "health-cache.json"), healthCache);
  }
  fs.writeFileSync(path.join(outDir, "index.html"), renderStatusHtml(meta), "utf8");
  return meta;
}
