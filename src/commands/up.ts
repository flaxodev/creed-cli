import { Command } from "commander";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import chalk from "chalk";
import ora from "ora";
import { printJson } from "../utils/output.js";

function run(cmd: string, args: string[], opts: { cwd?: string; env?: Record<string, string> } = {}): Promise<number> {
  return new Promise((resolveCode) => {
    const child = spawn(cmd, args, {
      stdio: "inherit",
      cwd: opts.cwd || process.cwd(),
      env: { ...process.env, ...opts.env },
      shell: false,
    });
    child.on("close", (code) => resolveCode(code ?? 1));
    child.on("error", () => resolveCode(1));
  });
}

function runQuiet(cmd: string, args: string[], opts: { cwd?: string } = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      stdio: ["ignore", "pipe", "pipe"],
      cwd: opts.cwd || process.cwd(),
      shell: false,
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (d) => (stdout += String(d)));
    child.stderr?.on("data", (d) => (stderr += String(d)));
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
    child.on("error", () => resolve({ code: 1, stdout, stderr }));
  });
}

function isCreedCheckout(dir: string): boolean {
  return existsSync(join(dir, "packages/creed-open/scripts/setup.mjs"));
}

function hasAppsOpen(dir: string): boolean {
  return existsSync(join(dir, "apps/open/package.json"));
}

function withGlobals<T extends Record<string, unknown>>(opts: T, cmd: Command): T {
  try {
    const g = (cmd as unknown as { optsWithGlobals: () => Record<string, unknown> }).optsWithGlobals?.() || {};
    return { ...g, ...opts } as T;
  } catch {
    return opts;
  }
}

function resolveTargetDir(requested: string, cwd: string): string {
  const cwdIsCheckout = isCreedCheckout(cwd);
  if (cwdIsCheckout && requested === "creed") {
    // If ./creed is a separate checkout, respect it; otherwise use cwd itself
    const candidate = join(cwd, "creed");
    if (existsSync(join(candidate, "packages/creed-open/scripts/setup.mjs"))) {
      return resolve(candidate);
    }
    return resolve(cwd);
  }
  return resolve(requested);
}

async function checkPrereqs(): Promise<void> {
  const nodeMajor = parseInt(process.versions.node.split(".")[0] || "0", 10);
  if (nodeMajor < 22) {
    console.error(chalk.red(`Node ${process.versions.node} is too old — Creed requires Node >=22.`));
    console.error(chalk.dim("Install from https://nodejs.org or use nvm/fnm: nvm install 22"));
    process.exit(1);
  }

  const gitCheck = await runQuiet("git", ["--version"]);
  if (gitCheck.code !== 0) {
    console.error(chalk.red("git not found — required to clone Creed."));
    console.error(chalk.dim("Install git: https://git-scm.com/downloads"));
    process.exit(1);
  }
}

async function waitForHealth(siteUrl: string, timeoutMs = 30_000): Promise<boolean> {
  const start = Date.now();
  const url = `${siteUrl.replace(/\/+$/, "")}/api/health`;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { method: "GET" });
      if (res.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 800));
  }
  return false;
}

async function ensureCheckout(targetDir: string, json = false): Promise<void> {
  if (existsSync(join(targetDir, "packages/creed-open/scripts/setup.mjs"))) {
    if (!json) console.log(chalk.dim(`Using existing checkout at ${targetDir}`));
    return;
  }
  if (existsSync(join(targetDir, "package.json"))) {
    // Directory exists but not a creed checkout — error
    console.error(chalk.red(`Directory ${targetDir} exists but is not a Creed checkout (missing packages/creed-open/scripts/setup.mjs).`));
    console.error(chalk.dim("Remove it or choose a different directory: creed up ./my-creed"));
    process.exit(1);
  }
  // Also handle case where targetDir === process.cwd() and cwd is checkout — already handled above
  if (targetDir === resolve(process.cwd()) && isCreedCheckout(process.cwd())) {
    return;
  }

  if (json) {
    const code = await runQuiet("git", ["clone", "https://github.com/hpbrn/creed.git", targetDir]);
    if (code.code !== 0) {
      console.error(chalk.dim(code.stderr || code.stdout));
      const retry = await run("git", ["clone", "https://github.com/hpbrn/creed.git", targetDir]);
      process.exit(retry);
    }
    return;
  }

  const spinner = ora(`Cloning https://github.com/hpbrn/creed.git → ${targetDir}`).start();
  const code = await runQuiet("git", ["clone", "https://github.com/hpbrn/creed.git", targetDir]);
  // runQuiet hides output; for clone we want inherit on failure. Use run for better UX if quiet fails?
  // We'll re-run with inherit if quiet failed to show error
  if (code.code !== 0) {
    spinner.fail("git clone failed");
    console.error(chalk.dim(code.stderr || code.stdout));
    // Try again with inherit to surface error
    const retry = await run("git", ["clone", "https://github.com/hpbrn/creed.git", targetDir]);
    process.exit(retry);
  }
  spinner.succeed(`Cloned to ${targetDir}`);
}

async function ensureInstall(targetDir: string, force?: boolean, json = false): Promise<void> {
  if (existsSync(join(targetDir, "node_modules")) && !force) {
    // Quick sanity: check if node_modules/.package-lock.json or package.json changed
    if (!json) console.log(chalk.dim("Dependencies already installed — skipping npm install (use creed up --force to reinstall)"));
    return;
  }
  if (json) {
    const hasLock = existsSync(join(targetDir, "package-lock.json"));
    const args = hasLock ? ["ci", "--prefer-offline"] : ["install"];
    const code = await run("npm", args, { cwd: targetDir });
    if (code !== 0) {
      console.error(chalk.red("npm install failed"));
      process.exit(code);
    }
    return;
  }
  const spinner = ora("Installing dependencies (npm install) — first run takes ~60s, next runs are instant").start();
  const hasLock = existsSync(join(targetDir, "package-lock.json"));
  const args = hasLock ? ["ci", "--prefer-offline"] : ["install"];
  // Use inherit so user sees progress; ora will be stopped before
  spinner.stop();
  console.log(chalk.bold(`Running npm ${args.join(" ")} in ${targetDir} ...`));
  const code = await run("npm", args, { cwd: targetDir });
  if (code !== 0) {
    console.error(chalk.red("npm install failed"));
    process.exit(code);
  }
  ora().succeed("Dependencies installed");
}

async function ensureSetup(targetDir: string, yes: boolean, json = false): Promise<void> {
  const script = join(targetDir, "packages/creed-open/scripts/setup.mjs");
  if (!existsSync(script)) {
    console.error(chalk.red(`Missing ${script} — not a valid Creed checkout.`));
    process.exit(1);
  }

  // If yes mode and env already exists, skip interactive setup for speed
  // Check for common env markers
  const hasEnv = existsSync(join(targetDir, "apps/open/.env")) || existsSync(join(targetDir, ".env")) || existsSync(join(targetDir, "apps/open/.env.local"));
  if (yes && hasEnv) {
    if (!json) console.log(chalk.dim("Env already exists — skipping setup (remove apps/open/.env to re-run)"));
    return;
  }

  if (!json) {
    console.log(chalk.bold("Running Creed setup (installer) ..."));
    if (yes) {
      console.log(chalk.dim("Non-interactive mode (--yes): using defaults, generating secrets, skipping prompts where possible."));
    } else {
      console.log(chalk.dim("This will check Node, collect Supabase keys, generate owner secrets, link project, preview and apply migrations."));
    }
  }

  // Detect if setup.mjs supports --yes
  let supportsYes = false;
  try {
    const content = readFileSync(script, "utf8");
    supportsYes = content.includes("--yes") || content.includes("non-interactive") || content.includes("NONINTERACTIVE");
  } catch {}

  const args: string[] = [script];
  if (yes && supportsYes) {
    args.push("--yes");
  } else if (yes) {
    // Pass --yes anyway — harmless if ignored, and set env hint
    args.push("--yes");
  }

  const env: Record<string, string> = {};
  if (yes) {
    env.CREED_SETUP_NONINTERACTIVE = "1";
    env.CI = "1";
  }

  const code = await run("node", args, { cwd: targetDir, env: Object.keys(env).length ? env : undefined });
  if (code !== 0) {
    console.error(chalk.red("Setup failed"));
    console.log(chalk.dim("Try running manually:"));
    console.log(chalk.dim(`  cd ${targetDir} && node packages/creed-open/scripts/setup.mjs`));
    console.log(chalk.dim("Or skip it for now: creed up --no-setup"));
    process.exit(code);
  }
}

async function ensureSupabase(targetDir: string, _port: string, json = false): Promise<void> {
  // Check if supabase CLI is available
  const versionCheck = await runQuiet("npx", ["supabase", "--version"], { cwd: targetDir });
  if (versionCheck.code !== 0) {
    // Try bare supabase
    const bare = await runQuiet("supabase", ["--version"]);
    if (bare.code !== 0) {
      if (!json) {
        console.log(chalk.yellow("Supabase CLI not found — skipping supabase start."));
        console.log(chalk.dim("Install: npm i -g supabase or brew install supabase/tap/supabase"));
        console.log(chalk.dim("Or run with --no-supabase if you use hosted Supabase."));
      }
      return;
    }
  }

  // Check if already running
  const status = await runQuiet("npx", ["supabase", "status"], { cwd: join(targetDir, "apps/open") });
  if (status.code === 0 && status.stdout.includes("API URL")) {
    if (!json) console.log(chalk.dim("Supabase already running — skipping start"));
    return;
  }

  if (json) {
    const cwd = hasAppsOpen(targetDir) ? join(targetDir, "apps/open") : targetDir;
    const code = await run("npx", ["supabase", "start"], { cwd });
    if (code !== 0 && !json) {
      console.log(chalk.yellow("Supabase start failed — continuing anyway (use --no-supabase to skip)."));
    }
    return;
  }

  const spinner = ora("Starting Supabase local (first run pulls Docker images ~30s, next runs ~3s)").start();
  // supabase start needs to run in apps/open
  const cwd = hasAppsOpen(targetDir) ? join(targetDir, "apps/open") : targetDir;
  spinner.stop();
  console.log(chalk.dim(`Running npx supabase start in ${cwd} ...`));
  const code = await run("npx", ["supabase", "start"], { cwd });
  if (code !== 0) {
    console.log(chalk.yellow("Supabase start failed — continuing anyway (use --no-supabase to skip)."));
    console.log(chalk.dim("If Docker is not running, start Docker Desktop and try again."));
  } else {
    ora().succeed("Supabase ready");
  }
}

async function startDev(targetDir: string, port: string, detached: boolean, siteUrl: string, json: boolean): Promise<void> {
  const cwd = targetDir;
  const hasOpen = hasAppsOpen(cwd);

  if (!json) {
    console.log(chalk.bold(`Starting Next.js dev on :${port} ...`));
    console.log(chalk.dim(`Site: ${siteUrl}`));
  }

  if (detached) {
    // Spawn detached
    const spinner = json ? null : ora(`Launching Next.js in background and waiting for ${siteUrl}/api/health`).start();
    const args = hasOpen && port === "3001" ? ["run", "dev"] : hasOpen ? ["next", "dev", "-p", port, "--turbopack"] : ["next", "dev", "-p", port];
    const cmd = hasOpen && port === "3001" ? "npm" : "npx";
    const child = spawn(cmd, args, {
      cwd: hasOpen && port !== "3001" ? join(cwd, "apps/open") : cwd,
      stdio: "ignore",
      detached: true,
      env: { ...process.env, PORT: port },
    });
    child.unref();

    const ok = await waitForHealth(siteUrl, 45_000);
    if (ok) {
      if (spinner) spinner.succeed(`Creed running at ${siteUrl}`);
      if (json) {
        printJson({ siteUrl, port: Number(port), cwd: targetDir, status: "running", detached: true });
      } else {
        console.log(chalk.green(`\n✓ Creed is live at ${siteUrl}`));
        console.log(chalk.dim(`  Logs: cd ${targetDir} && npm run dev`));
        console.log(chalk.dim(`  Stop: lsof -ti:${port} | xargs kill`));
        console.log(chalk.dim(`  Doctor: creed doctor --site ${siteUrl}`));
      }
    } else {
      if (spinner) spinner.warn("Next.js didn't become healthy in 45s — check logs");
      else console.error(`Next.js didn't become healthy at ${siteUrl}/api/health`);
      if (!json) console.log(chalk.dim(`  cd ${targetDir} && npm run dev`));
      if (json) printJson({ siteUrl, port: Number(port), cwd: targetDir, status: "unknown", detached: true });
    }
    return;
  }

  // Foreground — blocking
  const nextCode = await (async () => {
    const hasOpenPkg = existsSync(join(cwd, "apps/open/package.json"));
    if (hasOpenPkg) {
      if (port !== "3001") {
        return run("npx", ["next", "dev", "-p", port, "--turbopack"], { cwd: join(cwd, "apps/open") });
      } else {
        return run("npm", ["run", "dev"], { cwd });
      }
    } else {
      return run("npx", ["next", "dev", "-p", port], { cwd });
    }
  })();
  process.exit(nextCode);
}

function addUpCommand(program: Command, name: string, description: string, hidden = false) {
  const cmd = program
    .command(name)
    .description(description)
    .argument("[dir]", "Target directory (default: ./creed or cwd if inside checkout)", "creed")
    .option("--port <port>", "Port (default 3001 for Open, 3000 for Cloud)", "3001")
    .option("--yes", "Non-interactive — use defaults, skip prompts")
    .option("--no-supabase", "Skip `supabase start` (use hosted Supabase or already running)")
    .option("--no-install", "Skip npm install")
    .option("--no-setup", "Skip setup wizard")
    .option("--detach", "Run Next.js in background and return when healthy")
    .option("--force", "Force reinstall even if node_modules exists")
    .option("--json", "JSON output")
    .option("--open", "Open browser when ready");

  if (hidden) (cmd as unknown as { hideHelp: () => unknown }).hideHelp?.();

  cmd.action(
    async (
      dir: string,
      opts: {
        port?: string;
        yes?: boolean;
        supabase?: boolean;
        install?: boolean;
        setup?: boolean;
        detach?: boolean;
        force?: boolean;
        json?: boolean;
        open?: boolean;
      },
      cmdObj: Command
    ) => {
      const merged = withGlobals(opts as unknown as Record<string, unknown>, cmdObj) as typeof opts;
      const cwd = process.cwd();
      const port = merged.port || "3001";
      const yes = Boolean(merged.yes);
      const json = Boolean(merged.json);
      const detached = Boolean(merged.detach);
      const useInstall = merged.install !== false;
      const useSetup = merged.setup !== false;
      const useSupabase = merged.supabase !== false;

      const targetDir = resolveTargetDir(dir, cwd);
      const siteUrl = `http://localhost:${port}`;

      if (!json) {
        console.log(chalk.bold(`Creed up — instant self-host ${chalk.dim(`(${targetDir} → ${siteUrl})`)}`));
        if (yes) console.log(chalk.dim("Mode: --yes (non-interactive)"));
      }

      await checkPrereqs();

      // 1. Clone if needed
      // Special case: targetDir === cwd (inside checkout) — skip clone
      if (targetDir !== resolve(cwd) || !isCreedCheckout(cwd)) {
        await ensureCheckout(targetDir, json);
      } else {
        if (!json) console.log(chalk.dim(`Using current checkout: ${targetDir}`));
      }

      // 2. Install
      if (useInstall) {
        await ensureInstall(targetDir, merged.force, json);
      } else if (!json) {
        console.log(chalk.dim("Skipping npm install (--no-install)"));
      }

      // 3. Setup
      if (useSetup) {
        await ensureSetup(targetDir, yes, json);
      } else if (!json) {
        console.log(chalk.dim("Skipping setup (--no-setup)"));
      }

      // 4. Supabase
      if (useSupabase) {
        await ensureSupabase(targetDir, port, json);
      } else if (!json) {
        console.log(chalk.dim("Skipping supabase start (--no-supabase)"));
      }

      // 5. Dev
      if (merged.open && !detached) {
        // Open browser shortly after dev becomes healthy (non-blocking, dev is foreground)
        setTimeout(async () => {
          const ok = await waitForHealth(siteUrl, 60_000);
          if (ok) {
            const { default: open } = await import("open");
            await open(siteUrl).catch(() => {});
          }
        }, 1000);
      }

      await startDev(targetDir, port, detached, siteUrl, json);

      // Detached + --open: open after health check inside startDev succeeded
      if (merged.open && detached) {
        try {
          const { default: open } = await import("open");
          await open(siteUrl).catch(() => {});
        } catch {}
      }
    }
  );
  return cmd;
}

export function registerUpCommand(program: Command) {
  addUpCommand(program, "up", "Instantly install and self-host Creed (clone + install + setup + dev) — warm runs take ~3s");
  addUpCommand(program, "self-host", "Alias for `creed up`", true);
  addUpCommand(program, "quickstart", "Alias for `creed up`", true);
  addUpCommand(program, "host", "Alias for `creed up`", true);
}
