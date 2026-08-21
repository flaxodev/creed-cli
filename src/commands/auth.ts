import { Command } from "commander";
import inquirer from "inquirer";
import chalk from "chalk";
import { loadCredentials, saveCredentials, clearCredentials, getConfigDir, getCredentialsPath, getConfigPath, normalizeSiteUrl, resolveSiteUrl, loadConfig, saveConfig } from "../lib/config.js";
import { oauthLogin } from "../lib/auth.js";
import { error, success, warn, dim } from "../utils/output.js";

export function registerAuthCommands(program: Command) {
  const auth = program.command("auth").description("Authenticate with Creed");

  auth
    .command("login")
    .description("Log in to Creed (OAuth browser flow or paste a token)")
    .option("--site <url>", "Creed site URL (e.g. https://your-creed.example or http://localhost:3001)")
    .option("--token <token>", "Use an existing API token (xt_read_… / xt_proposal_… / xt_direct_…) instead of OAuth")
    .option("--scope <scope>", "OAuth scope (default: 'read propose')", "read propose")
    .option("--no-browser", "Don't auto-open browser, just print the URL")
    .option("--port <port>", "Loopback port for OAuth callback (0 = random)", (v) => parseInt(v, 10))
    .action(async (opts: { site?: string; token?: string; scope?: string; browser?: boolean; port?: number }, cmd: Command) => {
      // commander merges global + command opts; use optsWithGlobals to capture --site/--token passed globally
      const merged = (cmd as unknown as { optsWithGlobals: () => typeof opts }).optsWithGlobals?.() || opts;
      const effectiveToken = merged.token || opts.token;
      const effectiveSite = merged.site || opts.site;
      const cfg = loadConfig();

      // --token path: no browser, just store PAT
      if (effectiveToken) {
        const siteUrl = normalizeSiteUrl(effectiveSite || cfg.siteUrl || "http://localhost:3001");
        const token = effectiveToken.trim();
        if (!token) {
          error("Token is empty.");
          process.exit(1);
        }
        saveCredentials({
          siteUrl,
          token,
          accessToken: token,
          tokenType: "pat",
          scope: token.startsWith("xt_direct") ? "read propose direct_edit" : token.startsWith("xt_proposal") ? "read propose" : "read",
        });
        saveConfig({ ...cfg, siteUrl });
        success(`Saved token for ${siteUrl}`);
        console.log(dim(`Credentials: ${getCredentialsPath()}`));
        return;
      }

      // Interactive site prompt if not given
      let siteUrl = effectiveSite ? normalizeSiteUrl(effectiveSite) : cfg.siteUrl ? normalizeSiteUrl(cfg.siteUrl) : "";
      if (!siteUrl) {
        const ans = await inquirer.prompt<{ siteUrl: string }>([
          {
            type: "input",
            name: "siteUrl",
            message: "Creed site URL:",
            default: "http://localhost:3001",
            validate: (v: string) => (v.trim() ? true : "Required"),
          },
        ]);
        siteUrl = normalizeSiteUrl(ans.siteUrl);
      }

      // Offer choice: OAuth vs paste token
      const { method } = await inquirer.prompt<{ method: "oauth" | "token" }>([
        {
          type: "list",
          name: "method",
          message: `How do you want to authenticate to ${siteUrl}?`,
          choices: [
            { name: "Browser OAuth  (recommended) — opens Creed and asks you to allow", value: "oauth" },
            { name: "Paste a token (xt_read / xt_proposal / xt_direct) — for CI / scripts", value: "token" },
          ],
          default: "oauth",
        },
      ]);

      if (method === "token") {
        const { token } = await inquirer.prompt<{ token: string }>([
          { type: "password", name: "token", message: "Paste your Creed token:", mask: "*" },
        ]);
        const t = token.trim();
        if (!t) {
          error("No token pasted.");
          process.exit(1);
        }
        saveCredentials({
          siteUrl,
          token: t,
          accessToken: t,
          tokenType: "pat",
          scope: t.startsWith("xt_direct") ? "read propose direct_edit" : t.startsWith("xt_proposal") ? "read propose" : "read",
        });
        saveConfig({ ...cfg, siteUrl });
        success(`Saved token for ${siteUrl}`);
        console.log(dim(`Credentials: ${getCredentialsPath()}`));
        return;
      }

      // OAuth
      try {
        console.log(chalk.dim(`\nAuthenticating to ${siteUrl} with scope "${merged.scope || opts.scope}" ...`));
        const creds = await oauthLogin({
          siteUrl,
          scope: merged.scope || opts.scope,
          noBrowser: merged.browser === false,
          port: merged.port || opts.port,
        });
        saveConfig({ ...cfg, siteUrl });
        success(`\n✓ Logged in to ${creds.siteUrl}`);
        console.log(dim(`  scope: ${creds.scope}`));
        console.log(dim(`  credentials: ${getCredentialsPath()}`));
        console.log(dim(`  config: ${getConfigPath()}`));
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        error(`Login failed: ${msg}`);
        process.exit(1);
      }
    });

  auth
    .command("logout")
    .description("Log out and clear stored credentials")
    .option("--site <url>", "Only log out for this site (default: current)")
    .action(async (opts: { site?: string }) => {
      const creds = loadCredentials();
      if (!creds) {
        console.log(dim("Not logged in."));
        return;
      }
      // try revoke oauth token if we have one
      if (creds.tokenType === "oauth" && creds.accessToken && creds.clientId) {
        try {
          const siteUrl = creds.siteUrl;
          await fetch(`${siteUrl.replace(/\/+$/, "")}/api/oauth/revoke`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: creds.accessToken, client_id: creds.clientId }),
          }).catch(() => {});
        } catch {}
      }
      clearCredentials();
      success("Logged out. Cleared " + getCredentialsPath());
    });

  auth
    .command("status")
    .description("Show auth status")
    .option("--json", "JSON output")
    .option("--site <url>", "Site to check")
    .action(async (opts: { json?: boolean; site?: string }) => {
      const siteUrl = resolveSiteUrl(opts.site);
      const creds = loadCredentials();
      const cfg = loadConfig();
      if (opts.json) {
        console.log(
          JSON.stringify(
            {
              siteUrl,
              configDir: getConfigDir(),
              config: cfg,
              credentialsPath: getCredentialsPath(),
              authenticated: Boolean(creds?.accessToken || creds?.token),
              tokenType: creds?.tokenType || null,
              scope: creds?.scope || null,
              expiresAt: creds?.expiresAt || null,
              hasRefreshToken: Boolean(creds?.refreshToken),
            },
            null,
            2
          )
        );
        return;
      }
      console.log(chalk.bold("Creed auth status"));
      console.log(`  site:        ${siteUrl}`);
      console.log(`  config:      ${getConfigPath()}`);
      console.log(`  credentials: ${getCredentialsPath()}`);
      console.log(`  config dir:  ${getConfigDir()}`);
      if (!creds?.accessToken && !creds?.token) {
        console.log(chalk.yellow("\n  Not logged in. Run `creed auth login`.\n"));
        return;
      }
      console.log(`  authenticated: ${chalk.green("yes")}`);
      console.log(`  token type:  ${creds.tokenType || "unknown"}`);
      console.log(`  scope:       ${creds.scope || "—"}`);
      if (creds.expiresAt) console.log(`  expires:     ${creds.expiresAt}`);
      if (creds.tokenType === "pat" && creds.token) {
        console.log(`  token:       ${creds.token.slice(0, 12)}…${creds.token.slice(-4)}`);
      } else if (creds.accessToken) {
        console.log(`  access:      ${creds.accessToken.slice(0, 16)}…`);
      }
      if (creds.refreshToken) console.log(`  refresh:     ${chalk.dim("present")}`);
      // live check
      try {
        const res = await fetch(`${siteUrl.replace(/\/+$/, "")}/api/health`, { method: "GET" });
        console.log(`  health:      ${res.ok ? chalk.green(`${res.status} OK`) : chalk.yellow(`${res.status}`)}`);
      } catch (e) {
        console.log(`  health:      ${chalk.red("unreachable")} ${e instanceof Error ? e.message : ""}`);
      }
    });
}
