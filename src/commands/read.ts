import { Command } from "commander";
import { readCreed, listSections, getSection, searchSections, getRecentActivity, getQualityReport, listCreeds, getWritePolicy } from "../lib/api.js";
import { printJson, table, heading, dim } from "../utils/output.js";
import chalk from "chalk";

function withGlobals<T extends Record<string, unknown>>(opts: T, cmd: Command): T {
  try {
    const g = (cmd as unknown as { optsWithGlobals: () => Record<string, unknown> }).optsWithGlobals?.() || {};
    return { ...g, ...opts } as T;
  } catch {
    return opts;
  }
}

export function registerReadCommands(program: Command) {
  program
    .command("read")
    .description("Read your Creed (Markdown by default, --json for structured)")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token (or CREED_TOKEN env)")
    .option("--agent <name>", "Attribution name (e.g. cursor, claudecode, opencode)")
    .option("--json", "Output JSON instead of Markdown")
    .option("--creed <id>", "Creed id or name (for multi-Creed accounts)")
    .action(async (opts: { site?: string; token?: string; agent?: string; json?: boolean; creed?: string }, cmd: Command) => {
      const o = withGlobals(opts, cmd);
      const data = await readCreed({ siteUrl: o.site, token: o.token, agent: o.agent, json: o.json });
      if (o.json) {
        printJson(data);
        return;
      }
      if (typeof data === "string") {
        process.stdout.write(data + (data.endsWith("\n") ? "" : "\n"));
      } else {
        const obj = data as Record<string, unknown>;
        if (typeof obj.markdown === "string") process.stdout.write(obj.markdown + "\n");
        else if (typeof obj.payload === "string") process.stdout.write(obj.payload + "\n");
        else printJson(data);
      }
    });

  const sections = program.command("sections").description("Manage Creed sections");

  sections
    .command("list")
    .description("List sections (id, name, permission)")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--agent <name>", "Attribution")
    .option("--json", "JSON output")
    .action(async (opts: { site?: string; token?: string; agent?: string; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts, cmd);
      const list = await listSections({ siteUrl: o.site, token: o.token, agent: o.agent });
      if (o.json) {
        printJson(list);
        return;
      }
      if (list.length === 0) {
        console.log(chalk.yellow("No sections (not authenticated or empty Creed)."));
        return;
      }
      table(
        ["id", "name", "kind", "accent", "permission"],
        list.map((s) => [s.id, s.name, s.kind, s.accent, (s as unknown as { permission?: string }).permission || s.agentPermission || "—"]),
        { json: false }
      );
    });

  sections
    .command("get <id>")
    .description("Get a single section by id or name (case-insensitive)")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--agent <name>", "Attribution")
    .option("--json", "JSON output")
    .action(async (id: string, opts: { site?: string; token?: string; agent?: string; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts, cmd);
      const section = await getSection({ siteUrl: o.site, token: o.token, agent: o.agent, sectionId: id });
      if (o.json) {
        printJson(section);
        return;
      }
      console.log(heading(`## ${section.name}`));
      console.log(dim(`id: ${section.id}  accent: ${section.accent}  permission: ${section.agentPermission ?? "—"}  last: ${section.lastEditedLabel ?? "—"} by ${section.lastEditedBy ?? "—"}`));
      console.log("");
      const text = stripHtml(section.content || "");
      console.log(text || dim("(empty)"));
    });

  program
    .command("search <query>")
    .description("Search section names and bodies")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--agent <name>", "Attribution")
    .option("--limit <n>", "Max results (default 5, max 25)", (v) => parseInt(v, 10))
    .option("--json", "JSON output")
    .action(async (query: string, opts: { site?: string; token?: string; agent?: string; limit?: number; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts, cmd) as typeof opts;
      const res = await searchSections({ siteUrl: o.site, token: o.token, agent: o.agent, query, limit: o.limit });
      if (o.json) {
        printJson(res);
        return;
      }
      const arr = Array.isArray(res) ? res as Array<{ sectionId?: string; id?: string; name?: string; sectionName?: string; snippet?: string; excerpt?: string }> : [];
      if (arr.length === 0) {
        console.log(chalk.dim("No matches."));
        return;
      }
      for (const r of arr) {
        console.log(chalk.bold(r.sectionName || r.name || r.sectionId || r.id || "?") + chalk.dim(`  (${r.sectionId || r.id})`));
        const snippet = (r.snippet || r.excerpt || "") as string;
        if (snippet) console.log("  " + stripHtml(snippet).slice(0, 200));
        console.log("");
      }
    });

  program
    .command("activity")
    .description("Recent activity (proposals, accepts, direct edits)")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--limit <n>", "Limit (default 20, max 100)", (v) => parseInt(v, 10))
    .option("--since <iso>", "Only entries newer than ISO timestamp")
    .option("--json", "JSON output")
    .action(async (opts: { site?: string; token?: string; limit?: number; since?: string; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts, cmd) as typeof opts;
      const res = await getRecentActivity({ siteUrl: o.site, token: o.token, limit: o.limit, sinceISO: o.since });
      if (o.json) {
        printJson(res);
        return;
      }
      const arr = Array.isArray(res) ? res as Array<{ timeLabel?: string; createdAt?: string; actor?: string; summary?: string; status?: string; sectionName?: string }> : [];
      if (arr.length === 0) {
        console.log(chalk.dim("No activity yet."));
        return;
      }
      table(
        ["when", "actor", "status", "summary"],
        arr.map((e) => [e.timeLabel || e.createdAt || "—", e.actor || "—", e.status || "—", (e.summary || "").slice(0, 70)]),
        { json: false }
      );
    });

  program
    .command("quality")
    .description("Latest quality report (fresh/stale sections)")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--section <id>", "Filter to one section")
    .option("--json", "JSON output")
    .action(async (opts: { site?: string; token?: string; section?: string; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts, cmd) as typeof opts;
      const res = await getQualityReport({ siteUrl: o.site, token: o.token, sectionId: o.section });
      printJson(res);
    });

  program
    .command("creeds")
    .description("List Creeds you belong to (personal + shared)")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--json", "JSON output")
    .action(async (opts: { site?: string; token?: string; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts, cmd) as typeof opts;
      const res = await listCreeds({ siteUrl: o.site, token: o.token });
      if (o.json) {
        printJson(res);
        return;
      }
      const arr = Array.isArray(res) ? res as Array<{ id: string; name: string; type: string; role: string }> : [];
      if (arr.length === 0) console.log(chalk.dim("No creeds (not authenticated)."));
      else table(["id", "name", "type", "role"], arr.map((c) => [c.id.slice(0, 8), c.name, c.type, c.role]), { json: false });
    });

  program
    .command("policy")
    .description("Show write policy (which sections allow direct vs propose)")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--json", "JSON output")
    .action(async (opts: { site?: string; token?: string; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts, cmd) as typeof opts;
      const res = await getWritePolicy({ siteUrl: o.site, token: o.token });
      printJson(res);
    });
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}
