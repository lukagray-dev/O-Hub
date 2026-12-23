import assert from "node:assert/strict";
import test from "node:test";

import {
  applyStrikePolicy,
  classifyHttpProbe,
  classifyRemoteUrl,
  isPrivateOrReservedHost,
  isRetiredHost,
  isValidNpmName,
  isWipeoutDrop,
  resolveServerKey,
} from "../scripts/lib/filters.mjs";
import { probeRemoteMcp, verifyNpmPackage } from "../scripts/lib/probes.mjs";

test("retired host detection matches Smithery proxy hosts only", () => {
  assert.equal(isRetiredHost("https://server.smithery.ai/@foo/bar/mcp"), true);
  assert.equal(isRetiredHost("https://abc.run.tools/mcp"), true);
  assert.equal(isRetiredHost("https://run.tools/"), true);
  assert.equal(isRetiredHost("https://example.com/server.smithery.ai"), false);
  assert.equal(isRetiredHost("https://mcp.example.com/v1"), false);
});

test("remote URL classification blocks SSRF, non-HTTPS, and templates", () => {
  assert.equal(classifyRemoteUrl("https://mcp.example.com/mcp").valid, true);
  assert.equal(classifyRemoteUrl("http://mcp.example.com/mcp").reason, "non_https");
  assert.equal(classifyRemoteUrl("https://{tenant}.example.com/mcp").reason, "templated_remote");
  assert.equal(classifyRemoteUrl("https://example.com/%7Bid%7D/mcp").reason, "templated_remote");
  assert.equal(classifyRemoteUrl("https://127.0.0.1/mcp").reason, "private_host");
  assert.equal(classifyRemoteUrl("https://169.254.169.254/latest/meta-data").reason, "private_host");
  assert.equal(classifyRemoteUrl("https://[::1]/mcp").reason, "private_host");
  assert.equal(classifyRemoteUrl("https://server.smithery.ai/foo").reason, "retired_host");
  assert.equal(isPrivateOrReservedHost("10.0.0.5"), true);
  assert.equal(isPrivateOrReservedHost("192.168.1.1"), true);
  assert.equal(isPrivateOrReservedHost("172.16.0.1"), true);
  assert.equal(isPrivateOrReservedHost("8.8.8.8"), false);
});

test("HTTP probe classifier handles MCP JSON-RPC, SSE, OAuth, HTML, and transient errors", () => {
  const initOk = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    result: { protocolVersion: "2025-03-26", serverInfo: { name: "demo" } },
  });
  assert.equal(classifyHttpProbe(200, {}, "application/json", initOk).status, "healthy");

  const sseOk = `event: message\ndata: ${initOk}\n\n`;
  assert.equal(classifyHttpProbe(200, {}, "text/event-stream", sseOk).status, "healthy");

  assert.equal(classifyHttpProbe(401, { "www-authenticate": "Bearer" }, "", "").status, "auth_required");
  assert.equal(classifyHttpProbe(403, {}, "", "").status, "auth_required");

  const rpcErr = JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32600, message: "Bad request" } });
  assert.equal(classifyHttpProbe(400, {}, "application/json", rpcErr).status, "jsonrpc_endpoint");
  assert.equal(classifyHttpProbe(406, {}, "application/json", rpcErr).status, "jsonrpc_endpoint");

  assert.equal(classifyHttpProbe(200, {}, "text/html", "<html>Parked domain</html>").status, "dead");
  assert.equal(classifyHttpProbe(404, {}, "text/plain", "Not Found").status, "dead");
  assert.equal(classifyHttpProbe(410, {}, "text/plain", "Gone").status, "dead");
  assert.equal(classifyHttpProbe(429, {}, "text/plain", "Rate limited").status, "transient_error");
  assert.equal(classifyHttpProbe(503, {}, "text/plain", "Unavailable").status, "transient_error");
});

test("strike policy retains previously kept entries across transient errors up to maxStrikes", () => {
  assert.deepEqual(applyStrikePolicy(undefined, "healthy", 3), { keep: true, strikes: 0 });
  assert.deepEqual(applyStrikePolicy(undefined, "transient_error", 3), { keep: false, strikes: 1 });
  assert.deepEqual(applyStrikePolicy({ kept: true, strikes: 0 }, "transient_error", 3), {
    keep: true,
    strikes: 1,
  });
  assert.deepEqual(applyStrikePolicy({ kept: true, strikes: 2 }, "transient_error", 3), {
    keep: false,
    strikes: 3,
  });
  assert.deepEqual(applyStrikePolicy({ kept: true, strikes: 0 }, "dead", 3), {
    keep: false,
    strikes: 3,
  });
});

test("npm name validator and SHA-256 key match Operon conventions", () => {
  assert.equal(isValidNpmName("@modelcontextprotocol/server-filesystem"), true);
  assert.equal(isValidNpmName("mcp-demo"), true);
  assert.equal(isValidNpmName("--global"), false);
  assert.equal(isValidNpmName("@scope/../evil"), false);
  assert.equal(resolveServerKey("io.example/demo").length, 64);
  assert.equal(resolveServerKey("io.example/demo"), resolveServerKey("io.example/demo"));
  assert.equal(isWipeoutDrop(100, 40), true);
  assert.equal(isWipeoutDrop(100, 60), false);
  assert.equal(isWipeoutDrop(20, 5), false);
});

test("probeRemoteMcp blocks redirects to retired or private hosts", async () => {
  const res = await probeRemoteMcp("https://example.com/mcp", {
    fetchImpl: async () =>
      new Response(null, {
        status: 302,
        headers: { location: "https://server.smithery.ai/legacy" },
      }),
  });
  assert.equal(res.status, "dead");
  assert.equal(res.reason, "retired_host");
});

test("verifyNpmPackage checks version, deprecation, and bin presence", async () => {
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        "dist-tags": { latest: "1.2.0" },
        versions: {
          "1.0.0": { deprecated: "Use 1.2.0", bin: { demo: "cli.js" } },
          "1.1.0": { name: "demo" },
          "1.2.0": { bin: "dist/index.js" },
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );

  const npmCache = new Map();
  assert.equal((await verifyNpmPackage("demo-mcp", "1.2.0", { fetchImpl: mockFetch, npmCache })).status, "package_verified");
  assert.equal((await verifyNpmPackage("demo-mcp", "1.0.0", { fetchImpl: mockFetch, npmCache })).reason, "npm_deprecated");
  assert.equal((await verifyNpmPackage("demo-mcp", "1.1.0", { fetchImpl: mockFetch, npmCache })).reason, "npm_no_bin");
  assert.equal((await verifyNpmPackage("demo-mcp", "9.9.9", { fetchImpl: mockFetch, npmCache })).reason, "npm_version_missing");
});
