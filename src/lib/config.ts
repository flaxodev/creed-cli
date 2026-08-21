import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, unlinkSync } from "node:fs";

export type CreedConfig = {
  siteUrl?: string;
  defaultCreedId?: string;
  defaultAgent?: string;
  output?: "pretty" | "json" | "plain";
};

export type Credentials = {
  siteUrl: string;
  accessToken?: string;
  refreshToken?: string;
  tokenType?: "oauth" | "pat"; // pat = personal access token / xt_*
  scope?: string;
  expiresAt?: string;
  clientId?: string;
  token?: string; // for PAT, the raw xt_* token
  // per-creed grant (when OAuth)
  creedGrants?: Array<{ creedId: string; mode: string }>;
};

function configDir(): string {
  if (process.env.CREED_CONFIG_DIR) return process.env.CREED_CONFIG_DIR;
  if (process.env.XDG_CONFIG_HOME) return join(process.env.XDG_CONFIG_HOME, "creed");
  return join(homedir(), ".config", "creed");
}

export function getConfigDir(): string {
  const dir = configDir();
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function getConfigPath(): string {
  return join(getConfigDir(), "config.json");
}

export function getCredentialsPath(): string {
  return join(getConfigDir(), "credentials.json");
}

export function loadConfig(): CreedConfig {
  try {
    const p = getConfigPath();
    if (!existsSync(p)) return {};
    return JSON.parse(readFileSync(p, "utf8")) as CreedConfig;
  } catch {
    return {};
  }
}

export function saveConfig(cfg: CreedConfig) {
  const p = getConfigPath();
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(cfg, null, 2) + "\n", "utf8");
}

export function loadCredentials(): Credentials | null {
  // env override — highest priority for CI/scripts
  if (process.env.CREED_TOKEN) {
    const siteUrl =
      process.env.CREED_SITE_URL || loadConfig().siteUrl || "http://localhost:3001";
    return {
      siteUrl: normalizeSiteUrl(siteUrl),
      token: process.env.CREED_TOKEN,
      tokenType: "pat",
      accessToken: process.env.CREED_TOKEN,
    };
  }
  try {
    const p = getCredentialsPath();
    if (!existsSync(p)) return null;
    const data = JSON.parse(readFileSync(p, "utf8")) as Credentials;
    // env siteUrl overrides file siteUrl (handy for switching envs)
    if (process.env.CREED_SITE_URL) data.siteUrl = normalizeSiteUrl(process.env.CREED_SITE_URL);
    return data;
  } catch {
    return null;
  }
}

export function saveCredentials(creds: Credentials) {
  const p = getCredentialsPath();
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(creds, null, 2) + "\n", "utf8");
  try {
    chmodSync(p, 0o600);
  } catch {}
}

export function clearCredentials() {
  try {
    const p = getCredentialsPath();
    if (existsSync(p)) unlinkSync(p);
  } catch {}
}

export function normalizeSiteUrl(url: string): string {
  const t = url.trim().replace(/\/+$/, "");
  if (!t) return "http://localhost:3001";
  if (t.startsWith("http://") || t.startsWith("https://")) return t;
  return `https://${t}`;
}

export function resolveSiteUrl(cliSite?: string): string {
  if (cliSite) return normalizeSiteUrl(cliSite);
  if (process.env.CREED_SITE_URL) return normalizeSiteUrl(process.env.CREED_SITE_URL);
  const cfg = loadConfig();
  if (cfg.siteUrl) return normalizeSiteUrl(cfg.siteUrl);
  const creds = loadCredentials();
  if (creds?.siteUrl) return normalizeSiteUrl(creds.siteUrl);
  return "http://localhost:3001";
}

export function resolveToken(cliToken?: string): string | null {
  if (cliToken) return cliToken.trim();
  if (process.env.CREED_TOKEN) return process.env.CREED_TOKEN.trim();
  const creds = loadCredentials();
  if (creds?.accessToken) return creds.accessToken;
  if (creds?.token) return creds.token;
  return null;
}
