import { createServer, type Server } from "node:http";
import { randomBytes, createHash } from "node:crypto";
import open from "open";
import { saveCredentials, normalizeSiteUrl, type Credentials } from "./config.js";
import { error, warn } from "../utils/output.js";

const ACCESS_TTL_HINT = "1h";

function base64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function sha256Base64url(input: string): string {
  return createHash("sha256").update(input).digest("base64url");
}

function generateCodeVerifier(): string {
  return base64url(randomBytes(32));
}

function generateState(): string {
  return base64url(randomBytes(16));
}

async function fetchOAuthDiscovery(siteUrl: string): Promise<{
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
}> {
  const base = siteUrl.replace(/\/+$/, "");
  // Try standard OIDC discovery
  const candidates = [
    `${base}/.well-known/oauth-authorization-server`,
    `${base}/.well-known/oauth-authorization-server/mcp`,
    `${base}/.well-known/openid-configuration`,
  ];
  for (const url of candidates) {
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      if (res.ok) {
        const j = (await res.json()) as Record<string, unknown>;
        if (j.authorization_endpoint && j.token_endpoint) {
          return j as unknown as { authorization_endpoint: string; token_endpoint: string; registration_endpoint?: string };
        }
      }
    } catch {}
  }
  // Fallback to Creed convention
  return {
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
  };
}

async function registerClient(siteUrl: string): Promise<{ clientId: string; clientName: string }> {
  // Try dynamic client registration if server supports it, else generate ephemeral client_id
  const discovery = await fetchOAuthDiscovery(siteUrl).catch(() => null);
  if (discovery?.registration_endpoint) {
    try {
      const res = await fetch(discovery.registration_endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Creed CLI",
          redirect_uris: ["http://127.0.0.1/callback"], // placeholder — actual loopback filled later
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          scope: "read propose",
        }),
      });
      if (res.ok) {
        const j = (await res.json()) as { client_id?: string; client_name?: string };
        if (j.client_id) return { clientId: j.client_id, clientName: j.client_name || "Creed CLI" };
      }
    } catch {}
  }
  // Ephemeral: Creed allows any client_id that was previously registered viaoauth_clients insert;
  // For CLI we register via the public DCR endpoint at /api/oauth/register if present,
  // otherwise we use a synthetic id and rely on server's guard_oauth_client_registration trigger
  // The server's POST /mcp auth will create client on first authorize if using DCR elsewhere — fallback to random
  const clientId = `creed_cli_${base64url(randomBytes(12))}`;
  return { clientId, clientName: "Creed CLI" };
}

export type LoginOpts = {
  siteUrl: string;
  scope?: string;
  noBrowser?: boolean;
  port?: number;
};

export async function oauthLogin(opts: LoginOpts): Promise<Credentials> {
  const siteUrl = normalizeSiteUrl(opts.siteUrl);
  const scope = opts.scope || "read propose";
  const verifier = generateCodeVerifier();
  const challenge = sha256Base64url(verifier);
  const state = generateState();

  // Acquire loopback
  const port = opts.port ?? 0;
  let server: Server | null = null;
  let redirectUri = "";
  let codePromise: Promise<{ code: string; state: string }>;

  const codeResult = await new Promise<{ code: string; state: string }>((resolve, reject) => {
    server = createServer((req, res) => {
      const url = new URL(req.url || "/", `http://127.0.0.1`);
      if (url.pathname === "/callback") {
        const code = url.searchParams.get("code");
        const returnedState = url.searchParams.get("state");
        const err = url.searchParams.get("error");
        if (err) {
          res.writeHead(400, { "Content-Type": "text/html" });
          res.end(`<h1>Auth failed: ${err}</h1><p>${url.searchParams.get("error_description") || ""}</p>`);
          reject(new Error(`OAuth error: ${err} ${url.searchParams.get("error_description") || ""}`));
          server?.close();
          return;
        }
        if (!code) {
          res.writeHead(400, { "Content-Type": "text/html" });
          res.end("<h1>Missing code</h1>");
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(
          `<html><body style="font-family:system-ui;padding:40px;text-align:center"><h1>✓ Creed CLI connected</h1><p>You can close this window and return to the terminal.</p><script>setTimeout(()=>window.close(),1200)</script></body></html>`
        );
        server?.close();
        resolve({ code, state: returnedState || "" });
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });

    server.listen(port, "127.0.0.1", () => {
      const addr = server!.address() as { port: number };
      redirectUri = `http://127.0.0.1:${addr.port}/callback`;
      // Now build authorize URL
      (async () => {
        let clientId: string;
        try {
          const reg = await registerClient(siteUrl);
          clientId = reg.clientId;
          // Persist clientId for token step
          (server as unknown as { _creedClientId?: string })._creedClientId = clientId;
        } catch {
          clientId = `creed_cli_${base64url(randomBytes(12))}`;
          (server as unknown as { _creedClientId?: string })._creedClientId = clientId;
        }

        const discovery = await fetchOAuthDiscovery(siteUrl).catch(() => ({
          authorization_endpoint: `${siteUrl}/authorize`,
          token_endpoint: `${siteUrl}/api/oauth/token`,
        }));

        const authUrl = new URL(discovery.authorization_endpoint);
        authUrl.searchParams.set("response_type", "code");
        authUrl.searchParams.set("client_id", clientId);
        authUrl.searchParams.set("redirect_uri", redirectUri);
        authUrl.searchParams.set("scope", scope);
        authUrl.searchParams.set("state", state);
        authUrl.searchParams.set("code_challenge", challenge);
        authUrl.searchParams.set("code_challenge_method", "S256");
        authUrl.searchParams.set("resource", `${siteUrl.replace(/\/+$/, "")}/mcp`);

        const urlStr = authUrl.toString();
        if (opts.noBrowser) {
          console.log(`\nOpen this URL to authorize:\n${urlStr}\n`);
          console.log(`Waiting for callback on ${redirectUri} ...\n`);
        } else {
          console.log(`\nOpening browser for Creed auth:\n${urlStr}\n`);
          try {
            await open(urlStr);
          } catch {
            console.log(`Could not open browser. Please open manually:\n${urlStr}\n`);
          }
          console.log(`Waiting for callback on ${redirectUri} ...`);
        }
      })().catch(reject);
    });

    server.on("error", reject);
    // timeout 5 min
    setTimeout(() => {
      reject(new Error("OAuth login timed out after 5 minutes"));
      try { server?.close(); } catch {}
    }, 5 * 60 * 1000);
  });

  const { code, state: returnedState } = codeResult;
  if (returnedState && returnedState !== state) {
    warn(`State mismatch (expected ${state}, got ${returnedState}) — continuing anyway.`);
  }

  const clientId = (server as unknown as { _creedClientId?: string })?._creedClientId || `creed_cli_${base64url(randomBytes(12))}`;

  // Exchange code for tokens
  const discovery = await fetchOAuthDiscovery(siteUrl).catch(() => ({
    authorization_endpoint: `${siteUrl}/authorize`,
    token_endpoint: `${siteUrl}/api/oauth/token`,
  }));

  const tokenRes = await fetch(discovery.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
      resource: `${siteUrl.replace(/\/+$/, "")}/mcp`,
    }).toString(),
  });

  if (!tokenRes.ok) {
    const t = await tokenRes.text().catch(() => "");
    throw new Error(`Token exchange failed (${tokenRes.status}): ${t.slice(0, 800)}`);
  }

  const tokens = (await tokenRes.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in?: number;
    scope?: string;
    token_type?: string;
  };

  const creds: Credentials = {
    siteUrl,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    scope: tokens.scope || scope,
    tokenType: "oauth",
    clientId,
    expiresAt: new Date(Date.now() + (tokens.expires_in ? tokens.expires_in * 1000 : 60 * 60 * 1000)).toISOString(),
  };
  saveCredentials(creds);
  return creds;
}

export async function refreshAccessToken(creds: Credentials): Promise<Credentials | null> {
  if (!creds.refreshToken || !creds.clientId) return null;
  const discovery = await fetchOAuthDiscovery(creds.siteUrl).catch(() => ({
    authorization_endpoint: `${creds.siteUrl}/authorize`,
    token_endpoint: `${creds.siteUrl}/api/oauth/token`,
  }));
  try {
    const res = await fetch(discovery.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: creds.refreshToken,
        client_id: creds.clientId,
        resource: `${creds.siteUrl.replace(/\/+$/, "")}/mcp`,
      }).toString(),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { access_token: string; refresh_token: string; expires_in?: number; scope?: string };
    const next: Credentials = {
      ...creds,
      accessToken: j.access_token,
      refreshToken: j.refresh_token || creds.refreshToken,
      scope: j.scope || creds.scope,
      expiresAt: new Date(Date.now() + (j.expires_in ? j.expires_in * 1000 : 60 * 60 * 1000)).toISOString(),
    };
    saveCredentials(next);
    return next;
  } catch {
    return null;
  }
}

export async function ensureFreshToken(creds: Credentials): Promise<Credentials> {
  if (creds.tokenType !== "oauth" || !creds.expiresAt) return creds;
  const exp = new Date(creds.expiresAt).getTime();
  if (!Number.isFinite(exp) || exp - Date.now() > 5 * 60 * 1000) return creds;
  const refreshed = await refreshAccessToken(creds);
  return refreshed ?? creds;
}
