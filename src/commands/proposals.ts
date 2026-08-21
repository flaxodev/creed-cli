import { Command } from "commander";
import { getRecentActivity } from "../lib/api.js";
import { resolveSiteUrl } from "../lib/config.js";
import { printJson, table } from "../utils/output.js";
import chalk from "chalk";

function withGlobals<T extends Record<string, unknown>>(opts: T, cmd: Command): T {
  try {
    const g = (cmd as unknown as { optsWithGlobals: () => Record<string, unknown> }).optsWithGlobals?.() || {};
    return { ...g, ...opts } as T;
  } catch {
    return opts;
  }
}

export function registerProposalCommands(program: Command) {
  const proposals = program.command("proposal").alias("proposals").description("Proposals & activity");

  proposals
    .command("list")
    .description("List proposals (via activity feed — pending + recent)")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--agent <name>", "Attribution")
    .option("--limit <n>", "Limit (default 20)", (v) => parseInt(v, 10))
    .option("--status <status>", "Filter by status: pending|accepted|rejected|stale|direct|all (default: pending)", "pending")
    .option("--json", "JSON output")
    .action(async (opts: { site?: string; token?: string; agent?: string; limit?: number; status?: string; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts;
      const res = await getRecentActivity({ siteUrl: o.site, token: o.token, agent: o.agent, limit: o.limit ?? 20 });
      const arr = Array.isArray(res) ? (res as Array<{ id: string; proposalId?: string; status: string; summary: string; sectionName?: string; sectionId?: string; actor?: string; reason?: string }>) : [];
      let filtered = arr;
      if (o.status && o.status !== "all") {
        filtered = arr.filter((e) => e.status === o.status);
      }
      if (o.json) {
        printJson(filtered);
        return;
      }
      if (filtered.length === 0) {
        console.log(chalk.dim(`No proposals with status "${o.status}". Try --status all`));
        return;
      }
      table(
        ["id", "status", "section", "actor", "summary"],
        filtered.map((e) => [e.proposalId || e.id.slice(0, 8), e.status, e.sectionName || e.sectionId || "—", e.actor || "—", (e.summary || "").slice(0, 60)]),
        { json: false }
      );
    });

  proposals
    .command("activity")
    .description("Alias for `creed activity`")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--agent <name>", "Attribution")
    .option("--limit <n>", "Limit", (v) => parseInt(v, 10))
    .option("--json", "JSON output")
    .action(async (opts: { site?: string; token?: string; agent?: string; limit?: number; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts;
      const res = await getRecentActivity({ siteUrl: o.site, token: o.token, agent: o.agent, limit: o.limit ?? 20 });
      if (o.json) printJson(res);
      else {
        const arr = Array.isArray(res) ? res as Array<{ timeLabel?: string; actor?: string; status?: string; summary?: string }> : [];
        table(["when", "actor", "status", "summary"], arr.map((e) => [e.timeLabel || "—", e.actor || "—", e.status || "—", (e.summary || "").slice(0, 60)]), { json: false });
      }
    });
}

export function registerReviewCommands(program: Command) {
  const review = program.command("review").description("Review proposals (requires browser session — use propose via `sections update`)");
  review
    .command("accept <proposalId>")
    .description("Accept a proposal (session-authenticated, not PAT)")
    .option("--site <url>", "Creed site URL")
    .option("--json", "JSON output")
    .action(async (proposalId: string, opts: { site?: string; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts;
      const siteUrl = resolveSiteUrl(o.site);
      const res = await fetch(`${siteUrl.replace(/\/+$/, "")}/api/app/proposals/${proposalId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ decision: "accept" }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        console.error(chalk.red(`Accept failed (${res.status}): ${JSON.stringify(j).slice(0, 400)}`));
        console.error(chalk.dim("Note: this endpoint requires a web session cookie. For API tokens, proposals are auto-handled via direct/propose logic."));
        process.exit(1);
      }
      if (o.json) printJson(j);
      else console.log(chalk.green("✓ Accepted"), proposalId);
    });
  review
    .command("reject <proposalId>")
    .description("Reject a proposal")
    .option("--site <url>", "Creed site URL")
    .option("--json", "JSON output")
    .action(async (proposalId: string, opts: { site?: string; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts;
      const siteUrl = resolveSiteUrl(o.site);
      const res = await fetch(`${siteUrl.replace(/\/+$/, "")}/api/app/proposals/${proposalId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ decision: "reject" }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        console.error(chalk.red(`Reject failed (${res.status}): ${JSON.stringify(j).slice(0, 400)}`));
        process.exit(1);
      }
      if (o.json) printJson(j);
      else console.log(chalk.yellow("Rejected"), proposalId);
    });
}
