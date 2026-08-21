import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
const execAsync = promisify(exec);

const CLI = `node ${join(process.cwd(), "dist/cli.js")}`;

function createMockServer(): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const sections = [
      { id: "identity", name: "Identity", kind: "rich-text", accent: "identity", content: "<p>Test</p>", agentPermission: "propose" },
      { id: "goals", name: "Goals", kind: "rich-text", accent: "projects", content: "<p>Goals</p>", agentPermission: "propose" },
    ];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const url = new URL(req.url || "/", `http://localhost`);
        res.setHeader("Access-Control-Allow-Origin", "*");
        if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
        if (url.pathname === "/api/health" && req.method === "GET") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: "ok" }));
          return;
        }
        if (url.pathname === "/api/creed" && req.method === "GET") {
          const auth = req.headers.authorization || "";
          if (!auth.startsWith("Bearer xt_read")) {
            res.writeHead(401); res.end(JSON.stringify({ error: "Invalid" })); return;
          }
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("## Identity\n\nTest\n\n## Goals\n\nGoals\n");
          return;
        }
        if (url.pathname === "/mcp" && req.method === "POST") {
          const auth = req.headers.authorization || "";
          if (!auth.startsWith("Bearer ")) { res.writeHead(401); res.end(JSON.stringify({ error: "Missing" })); return; }
          // For PAT read, we simulate MCP failure for PAT, but for this mock we will handle read_creed via MCP as well
          // To test PAT fallback, we will make MCP return 401 for xt_ tokens to force HTTP fallback
          if (auth.includes("xt_read")) {
            res.writeHead(401, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "invalid_token" }));
            return;
          }
          const parsed = JSON.parse(body || "{}");
          const tool = parsed?.params?.name;
          if (tool === "read_creed") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: { content: [{ type: "text", text: "## Identity\n\nTest" }] } }));
            return;
          }
          if (tool === "list_sections") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: { content: [{ type: "text", text: JSON.stringify(sections) }] } }));
            return;
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: { content: [{ type: "text", text: JSON.stringify({ ok: true }) }] } }));
          return;
        }
        res.writeHead(404); res.end("not found");
      });
    });
    server.listen(0, () => {
      const addr = server.address() as { port: number };
      resolve({ server, port: addr.port });
    });
  });
}

describe("integration: mock server", () => {
  let server: Server;
  let port: number;
  let tmpDir: string;

  before(async () => {
    const mock = await createMockServer();
    server = mock.server;
    port = mock.port;
    tmpDir = mkdtempSync(join(tmpdir(), "creed-cli-int-"));
  });

  after(() => {
    server.close();
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  });

  it("read via PAT falls back to HTTP", async () => {
    const site = `http://localhost:${port}`;
    const { stdout } = await execAsync(`${CLI} read --site ${site} --token xt_read_test123`, { env: { ...process.env, CREED_CONFIG_DIR: tmpDir }, encoding: "utf8" });
    assert.match(stdout, /Identity/);
  });

  it("sections list via PAT uses markdown fallback", async () => {
    const site = `http://localhost:${port}`;
    const { stdout } = await execAsync(`${CLI} sections list --site ${site} --token xt_read_test123 --json`, { env: { ...process.env, CREED_CONFIG_DIR: tmpDir }, encoding: "utf8" });
    const data = JSON.parse(stdout);
    assert.ok(Array.isArray(data));
    assert.ok(data.length >= 1);
    assert.equal(data[0].id, "identity");
  });

  it("doctor succeeds with PAT", async () => {
    const site = `http://localhost:${port}`;
    const { stdout } = await execAsync(`${CLI} doctor --site ${site} --token xt_read_test123`, { env: { ...process.env, CREED_CONFIG_DIR: tmpDir }, encoding: "utf8" });
    assert.match(stdout, /All checks passed|Site reachable/);
  });

  it("config set/get", async () => {
    const dir = mkdtempSync(join(tmpdir(), "creed-cfg-"));
    await execAsync(`${CLI} config set siteUrl http://example.com`, { env: { ...process.env, CREED_CONFIG_DIR: dir }, encoding: "utf8" });
    const { stdout } = await execAsync(`${CLI} config get --json`, { env: { ...process.env, CREED_CONFIG_DIR: dir }, encoding: "utf8" });
    const data = JSON.parse(stdout);
    assert.equal(data.config.siteUrl, "http://example.com");
    rmSync(dir, { recursive: true, force: true });
  });
});
