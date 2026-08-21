import { Command } from "commander";
import { loadConfig, saveConfig, getConfigDir, getConfigPath, getCredentialsPath, loadCredentials } from "../lib/config.js";
import { printJson } from "../utils/output.js";
import chalk from "chalk";

export function registerConfigCommands(program: Command) {
  const config = program.command("config").description("Manage CLI config (~/.config/creed/)");

  config
    .command("get")
    .description("Show config")
    .option("--json", "JSON output")
    .action(async (opts: { json?: boolean }, cmd: Command) => {
      const g = (cmd as unknown as { optsWithGlobals: () => Record<string, unknown> }).optsWithGlobals?.() || {};
      const isJson = (opts.json as boolean) || (g.json as boolean);
      const cfg = loadConfig();
      const creds = loadCredentials();
      if (isJson) {
        printJson({ configPath: getConfigPath(), credentialsPath: getCredentialsPath(), config: cfg, hasCredentials: Boolean(creds?.accessToken || creds?.token) });
        return;
      }
      console.log(chalk.bold("Creed config"));
      console.log(`  path:        ${getConfigPath()}`);
      console.log(`  credentials: ${getCredentialsPath()}`);
      console.log(`  dir:         ${getConfigDir()}`);
      console.log("");
      console.log(chalk.dim(JSON.stringify(cfg, null, 2) || "{}"));
      if (creds) console.log(chalk.dim(`\nHas credentials: ${creds.tokenType} @ ${creds.siteUrl}`));
    });

  config
    .command("set <key> <value>")
    .description("Set a config key (siteUrl, defaultCreedId, defaultAgent, output)")
    .action(async (key: string, value: string) => {
      const cfg = loadConfig();
      const allowed = new Set(["siteUrl", "defaultCreedId", "defaultAgent", "output", "site", "creed", "agent"]);
      const mapped: Record<string, string> = { site: "siteUrl", creed: "defaultCreedId", agent: "defaultAgent" };
      const realKey = mapped[key] || key;
      if (!allowed.has(realKey)) {
        console.error(chalk.red(`Unknown key "${key}". Allowed: ${[...allowed].join(", ")}`));
        process.exit(1);
      }
      (cfg as Record<string, unknown>)[realKey] = value;
      saveConfig(cfg);
      console.log(chalk.green(`✓ Set ${realKey} = ${value}`));
    });

  config
    .command("unset <key>")
    .description("Unset a config key")
    .action(async (key: string) => {
      const cfg = loadConfig();
      const mapped: Record<string, string> = { site: "siteUrl", creed: "defaultCreedId", agent: "defaultAgent" };
      const realKey = mapped[key] || key;
      delete (cfg as Record<string, unknown>)[realKey];
      saveConfig(cfg);
      console.log(chalk.green(`✓ Unset ${realKey}`));
    });

  config
    .command("path")
    .description("Print config and credentials paths")
    .action(async () => {
      console.log(getConfigPath());
      console.log(getCredentialsPath());
      console.log(getConfigDir());
    });
}
