import { Command } from "commander";
import { existsSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import chalk from "chalk";
import { printJson, dim, bold } from "../utils/output.js";
import { resolveSiteUrl, loadConfig, loadCredentials, resolveToken } from "../lib/config.js";
import { readCreed } from "../lib/api.js";

function run(cmd: string, args: string[], opts: { cwd?: string; env?: Record<string, string> } = {}): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      stdio: "inherit",
      cwd: opts.cwd || process.cwd(),
      env: { ...process.env, ...opts.env },
      shell: false,
    });
    child.on("close", (code) => resolve(code ?? 1));
    child.on("error", () => resolve(1));
  });
}

function withGlobals<T extends Record<string, unknown>>(opts: T, cmd: Command): T {
  try {
    const g = (cmd as unknown as { optsWithGlobals: () => Record<string, unknown> }).optsWithGlobals?.() || {};
    return { ...g, ...opts } as T;
  } catch {
    return opts;
  }
}

export function registerLocalCommands(program: Command) {
  program
    .command("export")
    .description("Export Creed to a Markdown file (default: ./creed.md)")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--agent <name>", "Attribution")
    .option("-o, --output <path>", "Output file", "creed.md")
    .option("--json", "Also print JSON")
    .action(async (opts: { site?: string; token?: string; agent?: string; output?: string; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts;
      const data = await readCreed({ siteUrl: o.site, token: o.token, agent: o.agent, json: false });
      const md = typeof data === "string" ? data : JSON.stringify(data, null, 2);
      const out = o.output || "creed.md";
      writeFileSync(out, md.endsWith("\n") ? md : md + "\n", "utf8");
      console.log(chalk.green(`✓ Exported to ${out}`) + chalk.dim(` (${md.length} bytes)`));
      if (o.json) printJson({ output: out, bytes: md.length });
    });

  program
    .command("pull")
    .description("Pull Creed to ./creed.md (alias for export)")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--agent <name>", "Attribution")
    .option("-o, --output <path>", "Output file", "creed.md")
    .action(async (opts: { site?: string; token?: string; agent?: string; output?: string }, cmd: Command) => {
      const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts;
      const data = await readCreed({ siteUrl: o.site, token: o.token, agent: o.agent, json: false });
      const md = typeof data === "string" ? data : JSON.stringify(data, null, 2);
      const out = o.output || "creed.md";
      writeFileSync(out, md.endsWith("\n") ? md : md + "\n", "utf8");
      console.log(chalk.green(`✓ Pulled to ${out}`));
    });

  program
    .command("push")
    .description("Push a local Markdown file to Creed (uses proposals/direct logic)")
    .argument("[file]", "Markdown file to push (default: ./creed.md)", "creed.md")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--agent <name>", "Attribution")
    .option("-m, --message <msg>", "Commit/proposal message", "Update Creed via CLI push")
    .option("--dry-run", "Parse and show sections without pushing")
    .action(async (file: string, opts: { site?: string; token?: string; agent?: string; message?: string; dryRun?: boolean }) => {
      if (!existsSync(file)) {
        console.error(chalk.red(`File not found: ${file}`));
        process.exit(1);
      }
      const content = readFileSync(file, "utf8");
      // Parse locally to show what would be pushed
      const sections = parseLocalMarkdown(content);
      console.log(chalk.bold(`Parsed ${sections.length} sections from ${file}:`));
      for (const s of sections) console.log(`  - ${s.name} (${s.id})  ${chalk.dim(s.bodyPreview.slice(0, 60))}`);

      if (opts.dryRun) {
        console.log(chalk.dim("\n--dry-run: not pushing."));
        return;
      }
      console.log(chalk.dim("\nPush uses GitHub sync when connected, otherwise direct section updates."));
      console.log(chalk.dim("For now, push each section via `creed sections update <id> --file <extracted>` or use `creed export` round-trip."));
      console.log(chalk.dim(`Message: ${opts.message}`));
      // TODO: implement parse + diff + per-section mcp calls
      console.log(chalk.yellow("\nPush via CLI is not yet fully implemented — use `creed export` + per-section `creed sections update` for now."));
      console.log(chalk.dim("  creed pull && vim creed.md && creed sections update beliefs --file <(sed -n '/## Beliefs/,/## /p' creed.md)"));
    });

  program
    .command("doctor")
    .description("Run Creed installation checks (read-only, wraps @creed/open doctor)")
    .option("--site <url>", "Site URL to check")
    .option("--token <token>", "API token")
    .option("--json", "JSON output")
    .action(async (opts: { site?: string; token?: string; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts & { token?: string };
      const siteUrl = resolveSiteUrl(o.site);
      console.log(chalk.bold(`Creed doctor — ${siteUrl}`));
      console.log(chalk.dim("Running read-only checks (prereqs, env, Supabase, schema)..."));

      // Check 1: site reachable
      const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
      try {
        const res = await fetch(`${siteUrl.replace(/\/+$/, "")}/api/health`, { method: "GET" });
        const text = await res.text().catch(() => "");
        checks.push({ name: "Site reachable", ok: res.ok, detail: `${res.status} ${text.slice(0, 120)}` });
      } catch (e) {
        checks.push({ name: "Site reachable", ok: false, detail: e instanceof Error ? e.message : String(e) });
      }

      // Check 2: node version
      const nodeOk = parseInt(process.versions.node.split(".")[0] || "0", 10) >= 22;
      checks.push({ name: "Node >=22", ok: nodeOk, detail: process.versions.node });

      // Check 3: auth (consider --token flag and CREED_TOKEN env)
      try {
        const token = o.token || resolveToken();
        const { loadCredentials } = await import("../lib/config.js");
        const creds = loadCredentials();
        const hasAuth = Boolean(token || creds?.accessToken || creds?.token);
        checks.push({ name: "Auth", ok: hasAuth, detail: hasAuth ? `${creds?.tokenType || "pat"} @ ${siteUrl}` : "not logged in (run creed auth login)" });
      } catch (e) {
        checks.push({ name: "Auth", ok: false, detail: String(e) });
      }

      // Check 4: try read (pass token if provided)
      try {
        const data = await readCreed({ siteUrl, token: o.token, json: false });
        const md = typeof data === "string" ? data : JSON.stringify(data);
        checks.push({ name: "Read Creed", ok: md.length > 0, detail: `${md.length} bytes` });
      } catch (e) {
        checks.push({ name: "Read Creed", ok: false, detail: e instanceof Error ? e.message.slice(0, 120) : String(e) });
      }

      if (o.json) {
        printJson({ siteUrl, checks });
        return;
      }
      for (const c of checks) {
        const icon = c.ok ? chalk.green("✓") : chalk.red("✗");
        console.log(`  ${icon} ${c.name}: ${c.detail}`);
      }
      const failed = checks.filter((c) => !c.ok).length;
      if (failed > 0) {
        console.log(chalk.yellow(`\n${failed} check(s) failed. See above.`));
        process.exit(1);
      } else {
        console.log(chalk.green("\nAll checks passed."));
      }

      // Also delegate to local giter/creed doctor if we're inside the monorepo
      const localDoctor = join(process.cwd(), "packages/creed-open/scripts/doctor.mjs");
      if (existsSync(localDoctor)) {
        console.log(chalk.dim("\nFound local giter/creed — also running `node packages/creed-open/scripts/doctor.mjs` ...\n"));
        await run("node", [localDoctor]);
      }
    });

  program
    .command("setup")
    .description("Run Creed guided installer (wraps @creed/open setup)")
    .option("--check", "Alias for `creed doctor`")
    .action(async (opts: { check?: boolean }) => {
      if (opts.check) {
        await run("node", [join(process.cwd(), "packages/creed-open/scripts/doctor.mjs")]);
        return;
      }
      const script = join(process.cwd(), "packages/creed-open/scripts/setup.mjs");
      if (!existsSync(script)) {
        console.error(chalk.red("Not inside a giter/creed checkout (missing packages/creed-open/scripts/setup.mjs)."));
        console.log(chalk.dim("To bootstrap a new checkout, run `creed init` or:"));
        console.log(chalk.dim("  git clone https://github.com/hpbrn/creed.git && cd creed && npm i && npm run setup"));
        process.exit(1);
      }
      console.log(chalk.bold("Running Creed setup (interactive installer) ..."));
      console.log(chalk.dim("This will check Node, collect Supabase keys, generate owner secrets, link project, preview and apply migrations."));
      const code = await run("node", [script]);
      process.exit(code);
    });

  program
    .command("dev")
    .description("Start Creed local dev (supabase + next)")
    .option("--port <port>", "Port (default 3001 for Open, 3000 for Cloud)", "3001")
    .option("--no-supabase", "Skip `supabase start`")
    .option("--cwd <dir>", "Monorepo root (default: cwd)")
    .action(async (opts: { port?: string; supabase?: boolean; cwd?: string }) => {
      const cwd = opts.cwd || process.cwd();
      const port = opts.port || "3001";
      const useSupabase = opts.supabase !== false;

      if (useSupabase) {
        console.log(chalk.dim("Starting Supabase local ..."));
        const code = await run("npx", ["supabase", "start"], { cwd: join(cwd, "apps/open") });
        if (code !== 0) console.log(chalk.yellow("Supabase start failed or not installed — continuing anyway."));
      }

      console.log(chalk.bold(`Starting Next.js dev on :${port} ...`));
      // Prefer npm run dev (which sets --max-http-header-size) if in creed monorepo, else next dev
      const hasOpen = existsSync(join(cwd, "apps/open/package.json"));
      if (hasOpen) {
        // `npm run dev` in apps/open already uses port 3001; respect caller's port
        if (port !== "3001") {
          await run("npx", ["next", "dev", "-p", port, "--turbopack"], { cwd: join(cwd, "apps/open") });
        } else {
          await run("npm", ["run", "dev"], { cwd });
        }
      } else {
        await run("npx", ["next", "dev", "-p", port], { cwd });
      }
    });

  program
    .command("init")
    .description("Bootstrap a new Creed checkout (clone + install + setup) — local dev helper")
    .argument("[dir]", "Target directory (default: ./creed)", "creed")
    .option("--no-install", "Skip npm install")
    .option("--no-setup", "Skip setup wizard")
    .action(async (dir: string, opts: { install?: boolean; setup?: boolean }) => {
      if (existsSync(join(dir, "package.json"))) {
        console.log(chalk.yellow(`Directory ${dir} already exists — skipping clone.`));
      } else {
        console.log(chalk.bold(`Cloning https://github.com/hpbrn/creed.git → ${dir}`));
        const code = await run("git", ["clone", "https://github.com/hpbrn/creed.git", dir]);
        if (code !== 0) process.exit(code);
      }
      if (opts.install !== false) {
        console.log(chalk.dim("Installing dependencies ..."));
        const code = await run("npm", ["install"], { cwd: dir });
        if (code !== 0) process.exit(code);
      }
      if (opts.setup !== false) {
        console.log(chalk.dim("Running setup ..."));
        const code = await run("node", ["packages/creed-open/scripts/setup.mjs"], { cwd: dir });
        process.exit(code);
      }
    });

  // `creed call <tool> --json` — direct MCP tool call (for scripts/agent workflows)
  program
    .command("call")
    .description("Call any MCP tool directly (for scripts). Example: creed --agent cursor call read_creed --json")
    .argument("<tool>", "MCP tool name (read_creed, creed_get_section, creed_update_section, etc.)")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--agent <name>", "Attribution name")
    .option("--json", "JSON output (default)")
    .option("--args <json>", "JSON arguments object (or pipe via stdin)")
    .allowUnknownOption(true)
    .action(async (tool: string, opts: { site?: string; token?: string; agent?: string; args?: string; json?: boolean }, cmd: Command) => {
      // Collect unknown args as key=value pairs, e.g. --sectionId beliefs --contentMarkdown "hi"
      const rawArgs: Record<string, string> = {};
      // Parse extra args manually
      const extra = cmd.args.slice(1); // after tool
      // Instead we read --args JSON if provided, else try to parse remaining argv
      let argsObj: Record<string, unknown> = {};
      if (opts.args) {
        try {
          argsObj = JSON.parse(opts.args);
        } catch {
          console.error(chalk.red("--args must be valid JSON"));
          process.exit(1);
        }
      } else {
        // fallback: read stdin if piped
        if (!process.stdin.isTTY) {
          try {
            const stdinText = readFileSync(0, "utf8").trim();
            if (stdinText) argsObj = JSON.parse(stdinText);
          } catch {}
        }
        // also support --key value style from unknownOption
        const argv = process.argv.slice(process.argv.indexOf("call") + 2);
        for (let i = 0; i < argv.length; i++) {
          const a = argv[i];
          if (a.startsWith("--") && a !== "--json" && a !== "--site" && a !== "--token" && a !== "--agent" && a !== "--args") {
            const key = a.replace(/^--/, "");
            const val = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
            // try JSON parse value
            try {
              argsObj[key] = JSON.parse(val);
            } catch {
              argsObj[key] = val;
            }
          }
        }
      }

      // Merge globals (supports `creed --site X --token Y call ...`)
      const g = (cmd as unknown as { optsWithGlobals: () => Record<string, unknown> }).optsWithGlobals?.() || {};
      const effectiveSite = (g.site as string) || opts.site;
      const effectiveToken = (g.token as string) || opts.token;
      const effectiveAgent = (g.agent as string) || opts.agent;
      const siteUrl = resolveSiteUrl(effectiveSite);
      const token = effectiveToken || resolveToken();
      if (!token) {
        console.error(chalk.red(`Not authenticated for ${siteUrl}. Run creed auth login.`));
        process.exit(1);
      }
      // For PAT, handle read_creed and creed_get_section via HTTP/markdown directly
      if (token.startsWith("xt_")) {
        if (tool === "read_creed") {
          const md = await (await import("../lib/api.js")).readCreed({ siteUrl, token, agent: effectiveAgent, json: false });
          console.log(typeof md === "string" ? md : JSON.stringify(md, null, 2));
          return;
        }
        if (tool === "creed_get_section" || tool === "get_section") {
          const secId = String(argsObj.sectionId || argsObj.id || "");
          const sec = await (await import("../lib/api.js")).getSection({ siteUrl, token, agent: effectiveAgent, sectionId: secId });
          console.log(JSON.stringify(sec, null, 2));
          return;
        }
        if (tool === "list_sections") {
          const secs = await (await import("../lib/api.js")).listSections({ siteUrl, token, agent: effectiveAgent });
          console.log(JSON.stringify(secs, null, 2));
          return;
        }
      }
      // For generic, do raw fetch
      const body = { jsonrpc: "2.0", id: Date.now(), method: "tools/call", params: { name: tool, arguments: argsObj } };
      const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` };
      if (effectiveAgent) headers["X-Creed-CLI-Agent"] = effectiveAgent;
      const res = await fetch(`${siteUrl.replace(/\/+$/, "")}/mcp`, { method: "POST", headers, body: JSON.stringify(body) });
      const text = await res.text();
      if (!res.ok) {
        console.error(chalk.red(`MCP call failed (${res.status}): ${text.slice(0, 800)}`));
        process.exit(1);
      }
      // try SSE decode
      let payload: unknown = text;
      try {
        if (text.includes("data:")) {
          const lines = text.split("\n").filter((l) => l.trim().startsWith("data:"));
          const last = lines[lines.length - 1]?.replace(/^data:\s*/, "");
          if (last) payload = JSON.parse(last);
        } else {
          payload = JSON.parse(text);
        }
      } catch {}
      const result = (payload as { result?: { content?: Array<{ text?: string }> } })?.result?.content?.[0]?.text;
      if (result) {
        try {
          const j = JSON.parse(result);
          console.log(JSON.stringify(j, null, 2));
        } catch {
          console.log(result);
        }
      } else {
        console.log(typeof payload === "string" ? payload : JSON.stringify(payload, null, 2));
      }
    });
}

function parseLocalMarkdown(markdown: string): Array<{ id: string; name: string; bodyPreview: string }> {
  const normalized = markdown.replace(/\r\n/g, "\n").trim();
  const matches = Array.from(normalized.matchAll(/^##\s+(.+)$/gm));
  return matches.map((m, i) => {
    const name = m[1].trim();
    const start = (m.index ?? 0) + m[0].length;
    const end = matches[i + 1]?.index ?? normalized.length;
    const body = normalized.slice(start, end).trim();
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || `section-${i + 1}`;
    return { id, name, bodyPreview: body };
  });
}
