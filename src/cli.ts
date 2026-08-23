#!/usr/bin/env node
import { Command } from "commander";
import chalk from "chalk";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { registerAuthCommands } from "./commands/auth.js";
import { registerReadCommands } from "./commands/read.js";
import { registerWriteCommands } from "./commands/write.js";
import { registerProposalCommands, registerReviewCommands } from "./commands/proposals.js";
import { registerLocalCommands } from "./commands/local.js";
import { registerUpCommand } from "./commands/up.js";
import { registerConfigCommands } from "./commands/config.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
let pkgVersion = "0.1.0";
try {
  const pkg = JSON.parse(readFileSync(join(__dirname, "../package.json"), "utf8")) as { version?: string };
  if (pkg.version) pkgVersion = pkg.version;
} catch {}

const program = new Command();

program
  .name("creed")
  .description("Use and manage Creed directly from the terminal — agent workflows, scripts and local dev environments.")
  .version(pkgVersion, "-v, --version", "Show version")
  .helpOption("-h, --help", "Show help")
  .option("--site <url>", "Creed site URL (default: from config / http://localhost:3001)")
  .option("--token <token>", "API token (or CREED_TOKEN env)")
  .option("--agent <name>", "Attribution agent name (cursor, claudecode, opencode, etc.)")
  .option("--json", "JSON output where applicable");

// Global error handler
program.configureHelp({
  sortSubcommands: true,
  showGlobalOptions: true,
});

program.addHelpText(
  "after",
  `
${chalk.bold("Examples:")}
  ${chalk.dim("# auth")}
  creed auth login                              ${chalk.dim("interactive OAuth browser flow")}
  creed auth login --site https://your-creed.example --token xt_read_...
  creed auth status --json

  ${chalk.dim("# read")}
  creed read                                    ${chalk.dim("Markdown to stdout")}
  creed read --json | jq .                      ${chalk.dim("structured")}
  creed sections list                           ${chalk.dim("list sections")}
  creed sections get beliefs
  creed search "goals" --json
  creed activity --limit 20
  creed export -o creed.md

  ${chalk.dim("# write (agent-aware: direct vs propose auto-routed)")}
  echo "# Goals\\n- ship v2" | creed update goals --file -
  creed sections append work --file notes.md --reason "add context"
  creed sections create --name "Travel" --file travel.md --accent rose
  creed sections rename beliefs "Values"
  creed sections recolor beliefs identity
  creed sections reorder beliefs --position first
  creed sections delete old-section --force

  ${chalk.dim("# scripts / agent workflow")}
  npx creed-cli --agent cursor call read_creed --json
  creed call creed_get_section --args '{"sectionId":"beliefs"}' --json
  cat draft.md | creed --agent opencode call creed_update_section --args '{"sectionId":"beliefs"}'

  ${chalk.dim("# local dev — one command to self-host")}
  creed up --yes                                ${chalk.dim("instant self-host (clone+install+setup+dev, warm ~3s)")}
  creed up ./creed --port 3001 --detach --open
  creed doctor                                  ${chalk.dim("read-only checks")}
  creed setup                                   ${chalk.dim("interactive installer (inside giter/creed)") }
  creed dev --port 3001
  creed init creed --no-setup

  ${chalk.dim("Docs: https://docs.creed.md  •  Issues: https://github.com/hpbrn/creed")}
`
);

registerAuthCommands(program);
registerReadCommands(program);
registerWriteCommands(program);
registerProposalCommands(program);
registerReviewCommands(program);
registerLocalCommands(program);
registerUpCommand(program);
registerConfigCommands(program);

// --agent passthrough for `creed --agent cursor call ...`
program.hook("preAction", (thisCommand) => {
  // propagate global opts to subcommand if needed — commander does this automatically
});

program.parseAsync(process.argv).catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(chalk.red(msg));
  if (process.env.DEBUG) console.error(err);
  process.exit(1);
});
