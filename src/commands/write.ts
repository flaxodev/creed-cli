import { Command } from "commander";
import { readFileSync, existsSync } from "node:fs";
import {
  updateSection,
  appendToSection,
  createSection,
  deleteSection,
  renameSection,
  recolorSection,
  reorderSection,
} from "../lib/api.js";
import { printJson } from "../utils/output.js";
import chalk from "chalk";

function withGlobals<T extends Record<string, unknown>>(opts: T, cmd: Command): T {
  try {
    const g = (cmd as unknown as { optsWithGlobals: () => Record<string, unknown> }).optsWithGlobals?.() || {};
    return { ...g, ...opts } as T;
  } catch {
    return opts;
  }
}

function readInputFile(file?: string): string {
  if (!file || file === "-") {
    try {
      if (process.stdin.isTTY && (!file || file === "-")) return "";
      return readFileSync(0, "utf8");
    } catch {
      return "";
    }
  }
  if (!existsSync(file)) {
    console.error(chalk.red(`File not found: ${file}`));
    process.exit(1);
  }
  return readFileSync(file, "utf8");
}

export function registerWriteCommands(program: Command) {
  const update = program.command("update").description("Update a section's body (alias: sections update)");
  update
    .argument("<sectionId>", "Section id or name")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--agent <name>", "Attribution name")
    .option("--file <path>", "Markdown file to use as new body (default: stdin, use - for stdin)")
    .option("--reason <text>", "One-sentence reason for the change")
    .option("--json", "JSON output")
    .action(async (sectionId: string, opts: { site?: string; token?: string; agent?: string; file?: string; reason?: string; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts;
      const contentMarkdown = readInputFile(o.file);
      if (!contentMarkdown.trim()) {
        console.error(chalk.red("No content. Provide --file <path> or pipe Markdown via stdin."));
        console.error(chalk.dim('  creed update beliefs --file body.md'));
        console.error(chalk.dim('  cat body.md | creed update beliefs --file -'));
        process.exit(1);
      }
      const res = await updateSection({ siteUrl: o.site, token: o.token, agent: o.agent, sectionId, contentMarkdown, reason: o.reason });
      if (o.json) printJson(res);
      else console.log(chalk.green("✓ Updated"), sectionId, chalk.dim(JSON.stringify(res).slice(0, 200)));
    });

  const append = program.command("append").description("Append a chunk to a section (with HR separator)");
  append
    .argument("<sectionId>", "Section id or name")
    .option("--site <url>", "Creed site URL")
    .option("--token <token>", "API token")
    .option("--agent <name>", "Attribution name")
    .option("--file <path>", "Markdown file to append")
    .option("--reason <text>", "Reason")
    .option("--json", "JSON output")
    .action(async (sectionId: string, opts: { site?: string; token?: string; agent?: string; file?: string; reason?: string; json?: boolean }, cmd: Command) => {
      const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts;
      const contentMarkdown = readInputFile(o.file);
      if (!contentMarkdown.trim()) {
        console.error(chalk.red("No content to append. Provide --file or stdin."));
        process.exit(1);
      }
      const res = await appendToSection({ siteUrl: o.site, token: o.token, agent: o.agent, sectionId, contentMarkdown, reason: o.reason });
      if (o.json) printJson(res);
      else console.log(chalk.green("✓ Appended to"), sectionId);
    });

  // sections group (canonical) — already created in read.ts, so reuse it
  const sec = program.commands.find((c) => c.name() === "sections");
  if (!sec) {
    program.command("sections").description("Manage Creed sections");
    return;
  }

  const has = (name: string) => sec.commands.some((c) => c.name() === name);

  if (!has("update")) {
    sec
      .command("update <sectionId>")
      .description("Update a section's body")
      .option("--file <path>", "Markdown file (or - for stdin)")
      .option("--reason <text>", "Reason")
      .option("--site <url>", "Creed site URL")
      .option("--token <token>", "API token")
      .option("--agent <name>", "Attribution")
      .option("--json", "JSON output")
      .action(async (sectionId: string, opts: { file?: string; reason?: string; site?: string; token?: string; agent?: string; json?: boolean }, cmd: Command) => {
        const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts;
        const contentMarkdown = readInputFile(o.file);
        if (!contentMarkdown.trim()) {
          console.error(chalk.red("No content. Provide --file or stdin."));
          process.exit(1);
        }
        const res = await updateSection({ siteUrl: o.site, token: o.token, agent: o.agent, sectionId, contentMarkdown, reason: o.reason });
        if (o.json) printJson(res);
        else console.log(chalk.green("✓ Updated"), sectionId);
      });
  }

  if (!has("append")) {
    sec
      .command("append <sectionId>")
      .description("Append Markdown to a section")
      .option("--file <path>", "Markdown file")
      .option("--reason <text>", "Reason")
      .option("--site <url>", "Creed site URL")
      .option("--token <token>", "API token")
      .option("--agent <name>", "Attribution")
      .option("--json", "JSON output")
      .action(async (sectionId: string, opts: { file?: string; reason?: string; site?: string; token?: string; agent?: string; json?: boolean }, cmd: Command) => {
        const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts;
        const contentMarkdown = readInputFile(o.file);
        if (!contentMarkdown.trim()) {
          console.error(chalk.red("No content to append."));
          process.exit(1);
        }
        const res = await appendToSection({ siteUrl: o.site, token: o.token, agent: o.agent, sectionId, contentMarkdown, reason: o.reason });
        if (o.json) printJson(res);
        else console.log(chalk.green("✓ Appended to"), sectionId);
      });
  }

  if (!has("create")) {
    sec
      .command("create")
      .description("Create a new section")
      .requiredOption("--name <name>", "Section display name")
      .option("--file <path>", "Markdown body file")
      .option("--accent <accent>", "Accent key (identity, stack, mono, etc.)")
      .option("--after <sectionId>", "Insert after this section id")
      .option("--reason <text>", "Reason")
      .option("--site <url>", "Creed site URL")
      .option("--token <token>", "API token")
      .option("--agent <name>", "Attribution")
      .option("--json", "JSON output")
      .action(
        async (opts: {
          name: string;
          file?: string;
          accent?: string;
          after?: string;
          reason?: string;
          site?: string;
          token?: string;
          agent?: string;
          json?: boolean;
        }, cmd: Command) => {
          const o = withGlobals(opts as unknown as Record<string, unknown>, cmd) as typeof opts;
          const contentMarkdown = readInputFile(o.file) || "";
          if (!contentMarkdown.trim()) {
            console.error(chalk.yellow("Warning: creating section with empty body — continuing."));
          }
          const res = await createSection({
            siteUrl: o.site,
            token: o.token,
            agent: o.agent,
            name: o.name,
            contentMarkdown: contentMarkdown || "Start shaping this section.",
            accent: o.accent,
            insertAfterSectionId: o.after,
            reason: o.reason,
          });
          if (o.json) printJson(res);
          else console.log(chalk.green("✓ Created"), o.name, chalk.dim(JSON.stringify(res).slice(0, 200)));
        }
      );
  }

  if (!has("delete")) {
    sec
      .command("delete <sectionId>")
      .description("Delete a section (or propose delete)")
      .option("--reason <text>", "Reason")
      .option("--site <url>", "Creed site URL")
      .option("--token <token>", "API token")
      .option("--agent <name>", "Attribution")
      .option("--json", "JSON output")
      .option("--force", "Skip confirmation")
      .action(async (sectionId: string, opts: { reason?: string; site?: string; token?: string; agent?: string; json?: boolean; force?: boolean }, cmd: Command) => {
        const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts;
        if (!o.force) {
          console.log(chalk.yellow(`This will delete section "${sectionId}". Use --force to confirm.`));
          process.exit(1);
        }
        const res = await deleteSection({ siteUrl: o.site, token: o.token, agent: o.agent, sectionId, reason: o.reason });
        if (o.json) printJson(res);
        else console.log(chalk.green("✓ Deleted"), sectionId);
      });
  }

  if (!has("rename")) {
    sec
      .command("rename <sectionId> <newName>")
      .description("Rename a section")
      .option("--reason <text>", "Reason")
      .option("--site <url>", "Creed site URL")
      .option("--token <token>", "API token")
      .option("--agent <name>", "Attribution")
      .option("--json", "JSON output")
      .action(async (sectionId: string, newName: string, opts: { reason?: string; site?: string; token?: string; agent?: string; json?: boolean }, cmd: Command) => {
        const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts;
        const res = await renameSection({ siteUrl: o.site, token: o.token, agent: o.agent, sectionId, name: newName, reason: o.reason });
        if (o.json) printJson(res);
        else console.log(chalk.green("✓ Renamed"), sectionId, "→", newName);
      });
  }

  if (!has("recolor")) {
    sec
      .command("recolor <sectionId> <accent>")
      .description("Change a section's accent color (e.g. identity, stack, mono, yellow)")
      .option("--reason <text>", "Reason")
      .option("--site <url>", "Creed site URL")
      .option("--token <token>", "API token")
      .option("--agent <name>", "Attribution")
      .option("--json", "JSON output")
      .action(async (sectionId: string, accent: string, opts: { reason?: string; site?: string; token?: string; agent?: string; json?: boolean }, cmd: Command) => {
        const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts;
        const res = await recolorSection({ siteUrl: o.site, token: o.token, agent: o.agent, sectionId, accent, reason: o.reason });
        if (o.json) printJson(res);
        else console.log(chalk.green("✓ Recolored"), sectionId, "→", accent);
      });
  }

  if (!has("reorder")) {
    sec
      .command("reorder <sectionId>")
      .description("Move a section (provide --after or --position first|last)")
      .option("--after <sectionId>", "Place after this section")
      .option("--position <pos>", "first or last")
      .option("--reason <text>", "Reason")
      .option("--site <url>", "Creed site URL")
      .option("--token <token>", "API token")
      .option("--agent <name>", "Attribution")
      .option("--json", "JSON output")
      .action(
        async (
          sectionId: string,
          opts: { after?: string; position?: string; reason?: string; site?: string; token?: string; agent?: string; json?: boolean },
          cmd: Command
        ) => {
          const o = withGlobals(opts as Record<string, unknown>, cmd) as typeof opts;
          if (!o.after && !o.position) {
            console.error(chalk.red("Provide --after <id> or --position first|last"));
            process.exit(1);
          }
          const res = await reorderSection({
            siteUrl: o.site,
            token: o.token,
            agent: o.agent,
            sectionId,
            afterSectionId: o.after,
            position: o.position as "first" | "last" | undefined,
            reason: o.reason,
          });
          if (o.json) printJson(res);
          else console.log(chalk.green("✓ Reordered"), sectionId);
        }
      );
  }
}
