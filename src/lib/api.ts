import { resolveSiteUrl, resolveToken, loadCredentials } from "./config.js";

export type CreedSection = {
  id: string;
  name: string;
  kind: string;
  accent: string;
  content: string;
  agentPermission?: string;
  agentWritable?: boolean;
  lastEditedBy?: string;
  lastEditedLabel?: string;
};

export type CreedStateLike = {
  readUrl?: string;
  readToken?: string;
  mcpUrl?: string;
  sections: CreedSection[];
  proposals?: ProposalLike[];
  activity?: ActivityLike[];
  settings?: unknown;
  user?: unknown;
  creedId?: string;
  creedType?: string;
  creeds?: Array<{ id: string; name: string; type: string; role: string }>;
};

export type ProposalLike = {
  id: string;
  sectionId: string;
  sectionName: string;
  status: string;
  agentName: string;
  reason: string;
  draft?: unknown;
  createdAt?: string;
};

export type ActivityLike = {
  id: string;
  sectionId: string;
  sectionName: string;
  actor: string;
  summary: string;
  status: string;
  timeLabel?: string;
  createdAt?: string;
};

export type ApiOpts = {
  siteUrl?: string;
  token?: string;
  agent?: string;
};

// internal fetch helper with auth + error mapping
async function apiFetch(
  siteUrl: string,
  path: string,
  init: RequestInit & { token?: string } = {}
): Promise<Response> {
  const url = `${siteUrl.replace(/\/+$/, "")}${path}`;
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.token) headers["Authorization"] = `Bearer ${init.token}`;
  // X-Creed-CLI-Agent for attribution (mirrors MCP MCP_CORS_HEADERS allowlist)
  const agent = (init as unknown as { agent?: string }).agent;
  if (agent) headers["X-Creed-CLI-Agent"] = agent;

  const res = await fetch(url, { ...init, headers });
  return res;
}

function isPatToken(t: string) { return t.startsWith("xt_"); }

export async function requireAuth(opts: ApiOpts): Promise<{ siteUrl: string; token: string }> {
  const siteUrl = resolveSiteUrl(opts.siteUrl);
  const token = resolveToken(opts.token);
  if (!token) {
    const creds = loadCredentials();
    const hint = creds ? "" : " Run `creed auth login` first.";
    throw new Error(`Not authenticated for ${siteUrl}.${hint} Or pass --token / CREED_TOKEN.`);
  }
  return { siteUrl, token };
}

// ---- MCP JSON-RPC helper (POST /mcp) ----
async function mcpCall<T>(
  siteUrl: string,
  token: string,
  toolName: string,
  args: Record<string, unknown>,
  agent?: string
): Promise<T> {
  const body = {
    jsonrpc: "2.0",
    id: Date.now(),
    method: "tools/call",
    params: {
      name: toolName,
      arguments: args,
    },
  };
  const res = await apiFetch(siteUrl, "/mcp", {
    method: "POST",
    token,
    agent,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify(body),
  } as RequestInit & { token?: string } & { agent?: string });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    // try parse JSON error
    let msg = text;
    try {
      const j = JSON.parse(text);
      msg = j?.error?.message || j?.error || j?.message || text;
    } catch {}
    throw new Error(`MCP ${toolName} failed (${res.status}): ${msg.slice(0, 400)}`);
  }
  const text = await res.text();
  // MCP may return SSE stream or JSON — handle both
  // SSE style: data: {...}\n\n
  let payload: unknown = null;
  if (text.includes("event:") || text.includes("data:")) {
    const lines = text.split("\n").filter((l) => l.trim().startsWith("data:"));
    const last = lines[lines.length - 1];
    if (last) {
      const json = last.replace(/^data:\s*/, "");
      try {
        payload = JSON.parse(json);
      } catch {
        payload = null;
      }
    }
  } else {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  // JSON-RPC envelope: { result: { content: [{type:"text", text: "...json..."}] } }
  const result = (payload as { result?: { content?: Array<{ text?: string }> } } | null)?.result;
  const contentText = result?.content?.[0]?.text;
  if (contentText) {
    try {
      return JSON.parse(contentText) as T;
    } catch {
      return contentText as unknown as T;
    }
  }
  return payload as T;
}

// ---- HTTP fallback helpers (GET /api/creed etc) ----
async function httpReadCreed(siteUrl: string, token: string): Promise<string> {
  const res = await apiFetch(siteUrl, "/api/creed", {
    method: "GET",
    token,
    headers: { Accept: "text/plain" },
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Read failed (${res.status}): ${t.slice(0, 400)}`);
  }
  return await res.text();
}

// ---- Public API ----
export async function readCreed(opts: ApiOpts & { json?: boolean }): Promise<unknown> {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    const md = await httpReadCreed(siteUrl, token);
    if (opts.json) return { markdown: md };
    return md;
  }
  try {
    const data = await mcpCall<unknown>(siteUrl, token, "read_creed", {}, opts.agent);
    if (typeof data === "string") return data;
    return data;
  } catch (e) {
    const md = await httpReadCreed(siteUrl, token);
    if (opts.json) return { markdown: md };
    return md;
  }
}

export async function listSections(opts: ApiOpts): Promise<CreedSection[]> {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    const md = await httpReadCreed(siteUrl, token);
    return parseMarkdownSections(md);
  }
  try {
    const raw = await mcpCall<Array<Record<string, unknown>>>(siteUrl, token, "list_sections", {}, opts.agent);
    if (Array.isArray(raw)) {
      return raw.map((s) => ({
        id: String(s.id || ""),
        name: String(s.name || ""),
        kind: String(s.kind || "rich-text"),
        accent: String(s.accent || "custom"),
        content: String(s.content || ""),
        agentPermission: String(s.permission || s.agentPermission || ""),
        agentWritable: Boolean(s.agentWritable ?? (s.permission === "propose" || s.permission === "direct")),
        lastEditedBy: s.lastEditedBy as string | undefined,
        lastEditedLabel: s.lastEditedLabel as string | undefined,
      }));
    }
  } catch {}
  const md = (await readCreed({ ...opts, json: false })) as string;
  if (typeof md === "string") {
    return parseMarkdownSections(md);
  }
  return [];
}

export async function getSection(opts: ApiOpts & { sectionId: string }): Promise<CreedSection> {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    const md = await httpReadCreed(siteUrl, token);
    const sections = parseMarkdownSections(md);
    const found = sections.find(s => s.id === opts.sectionId || s.name.toLowerCase() === opts.sectionId.toLowerCase() || s.id.toLowerCase() === opts.sectionId.toLowerCase());
    if (!found) throw new Error(`No section matches "${opts.sectionId}". Available: ${sections.map(s=>s.id).join(", ")}`);
    return found;
  }
  const raw = await mcpCall<Record<string, unknown>>(siteUrl, token, "creed_get_section", { sectionId: opts.sectionId }, opts.agent);
  if (raw && typeof raw === "object" && "permission" in raw && !("agentPermission" in raw)) {
    (raw as Record<string, unknown>).agentPermission = raw.permission;
  }
  return raw as unknown as CreedSection;
}

export async function searchSections(opts: ApiOpts & { query: string; limit?: number }) {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    const md = await httpReadCreed(siteUrl, token);
    const sections = parseMarkdownSections(md);
    const q = opts.query.toLowerCase();
    const hits = sections.filter(s => s.name.toLowerCase().includes(q) || s.content.toLowerCase().includes(q)).map(s => ({ sectionId: s.id, sectionName: s.name, snippet: s.content.slice(0,200) }));
    return hits.slice(0, opts.limit ?? 5);
  }
  return await mcpCall<unknown>(siteUrl, token, "creed_search", { query: opts.query, limit: opts.limit ?? 5 }, opts.agent);
}

export async function getRecentActivity(opts: ApiOpts & { limit?: number; sinceISO?: string }) {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    // PAT has no activity endpoint; return empty with hint via console? Just return empty.
    return [];
  }
  return await mcpCall<unknown>(siteUrl, token, "creed_get_recent_activity", { limit: opts.limit ?? 20, sinceISO: opts.sinceISO }, opts.agent);
}

export async function getQualityReport(opts: ApiOpts & { sectionId?: string }) {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    return { available: false, reason: "Quality report requires OAuth. Use `creed auth login` with browser flow." };
  }
  return await mcpCall<unknown>(siteUrl, token, "creed_get_quality_report", opts.sectionId ? { sectionId: opts.sectionId } : {}, opts.agent);
}

export async function listCreeds(opts: ApiOpts) {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    return [{ id: "personal", name: "Personal", type: "personal", role: "owner" }];
  }
  return await mcpCall<unknown>(siteUrl, token, "list_creeds", {}, opts.agent);
}

export async function getWritePolicy(opts: ApiOpts) {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    const md = await httpReadCreed(siteUrl, token);
    const sections = parseMarkdownSections(md);
    return {
      preferredMode: "proposals_only",
      requireApproval: true,
      modeIsMixed: false,
      sectionPermissions: sections.map(s => ({ id: s.id, name: s.name, permission: "propose" })),
      editableSections: sections.map(s => ({ id: s.id, name: s.name, kind: s.kind })),
      validAccentKeys: ["identity","stack","mono","custom"]
    };
  }
  return await mcpCall<unknown>(siteUrl, token, "get_write_policy", {}, opts.agent);
}

export async function updateSection(
  opts: ApiOpts & { sectionId: string; contentMarkdown: string; reason?: string }
) {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    // For PAT, use HTTP proposal endpoint directly (requires proposal token)
    const body = {
      id: `cli-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,
      sectionId: opts.sectionId,
      sectionName: opts.sectionId,
      agentName: opts.agent || "creed-cli",
      changeType: "refines-existing",
      reason: opts.reason || "Updated via CLI",
      impact: "future-responses",
      confidence: "durable",
      draft: { kind: "rich-text", contentMarkdown: opts.contentMarkdown },
    };
    return await postProposal(siteUrl, token, body);
  }
  return await mcpCall<unknown>(siteUrl, token, "creed_update_section", { sectionId: opts.sectionId, contentMarkdown: opts.contentMarkdown, reason: opts.reason }, opts.agent);
}

export async function appendToSection(
  opts: ApiOpts & { sectionId: string; contentMarkdown: string; reason?: string }
) {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    // For PAT, try to read with read token if available (since GET /api/creed only works with read token)
    let md: string | null = null;
    try {
      md = await httpReadCreed(siteUrl, token);
    } catch {
      // fallback: try with read token from credentials if different
      try {
        const creds = loadCredentials();
        const readTok = (creds as unknown as { readToken?: string })?.readToken || (creds?.token?.startsWith("xt_read") ? creds.token : null);
        if (readTok && readTok !== token) md = await httpReadCreed(siteUrl, readTok);
      } catch {}
    }
    let after = opts.contentMarkdown;
    if (md) {
      const sections = parseMarkdownSections(md);
      const sec = sections.find(s => s.id === opts.sectionId || s.name.toLowerCase() === opts.sectionId.toLowerCase());
      if (sec) after = sec.content + "\n\n" + opts.contentMarkdown;
    }
    const body = {
      id: `cli-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,
      sectionId: opts.sectionId,
      sectionName: opts.sectionId,
      agentName: opts.agent || "creed-cli",
      changeType: "refines-existing",
      reason: opts.reason || "Appended via CLI",
      impact: "future-responses",
      confidence: "durable",
      draft: { kind: "rich-text", contentMarkdown: after },
    };
    return await postProposal(siteUrl, token, body);
  }
  return await mcpCall<unknown>(siteUrl, token, "creed_append_to_section", { sectionId: opts.sectionId, contentMarkdown: opts.contentMarkdown, reason: opts.reason }, opts.agent);
}

export async function createSection(
  opts: ApiOpts & { name: string; contentMarkdown: string; accent?: string; insertAfterSectionId?: string; reason?: string }
) {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    const body = {
      id: `cli-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,
      sectionId: "new-section",
      sectionName: opts.name,
      agentName: opts.agent || "creed-cli",
      changeType: "new-memory",
      reason: opts.reason || "Created via CLI",
      impact: "future-responses",
      confidence: "durable",
      draft: { kind: "new-section", name: opts.name, contentMarkdown: opts.contentMarkdown, accent: opts.accent, insertAfterSectionId: opts.insertAfterSectionId },
    };
    return await postProposal(siteUrl, token, body);
  }
  return await mcpCall<unknown>(siteUrl, token, "creed_create_section", { name: opts.name, contentMarkdown: opts.contentMarkdown, accent: opts.accent, insertAfterSectionId: opts.insertAfterSectionId, reason: opts.reason }, opts.agent);
}

export async function deleteSection(opts: ApiOpts & { sectionId: string; reason?: string }) {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    const body = {
      id: `cli-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,
      sectionId: opts.sectionId,
      sectionName: opts.sectionId,
      agentName: opts.agent || "creed-cli",
      changeType: "refines-existing",
      reason: opts.reason || "Deleted via CLI",
      impact: "future-responses",
      confidence: "durable",
      draft: { kind: "delete-section" },
    };
    return await postProposal(siteUrl, token, body);
  }
  return await mcpCall<unknown>(siteUrl, token, "creed_delete_section", { sectionId: opts.sectionId, reason: opts.reason }, opts.agent);
}

export async function renameSection(opts: ApiOpts & { sectionId: string; name: string; reason?: string }) {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    const body = {
      id: `cli-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,
      sectionId: opts.sectionId,
      sectionName: opts.sectionId,
      agentName: opts.agent || "creed-cli",
      changeType: "refines-existing",
      reason: opts.reason || "Renamed via CLI",
      impact: "future-responses",
      confidence: "durable",
      draft: { kind: "rename-section", name: opts.name },
    };
    return await postProposal(siteUrl, token, body);
  }
  return await mcpCall<unknown>(siteUrl, token, "creed_rename_section", { sectionId: opts.sectionId, name: opts.name, reason: opts.reason }, opts.agent);
}

export async function recolorSection(opts: ApiOpts & { sectionId: string; accent: string; reason?: string }) {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    const body = {
      id: `cli-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,
      sectionId: opts.sectionId,
      sectionName: opts.sectionId,
      agentName: opts.agent || "creed-cli",
      changeType: "refines-existing",
      reason: opts.reason || "Recolored via CLI",
      impact: "future-responses",
      confidence: "durable",
      draft: { kind: "recolor-section", accent: opts.accent },
    };
    return await postProposal(siteUrl, token, body);
  }
  return await mcpCall<unknown>(siteUrl, token, "creed_recolor_section", { sectionId: opts.sectionId, accent: opts.accent, reason: opts.reason }, opts.agent);
}

export async function reorderSection(
  opts: ApiOpts & { sectionId: string; afterSectionId?: string; position?: "first" | "last"; reason?: string }
) {
  const { siteUrl, token } = await requireAuth(opts);
  if (isPatToken(token)) {
    const body = {
      id: `cli-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,
      sectionId: opts.sectionId,
      sectionName: opts.sectionId,
      agentName: opts.agent || "creed-cli",
      changeType: "refines-existing",
      reason: opts.reason || "Reordered via CLI",
      impact: "future-responses",
      confidence: "durable",
      draft: { kind: "reorder-section", afterSectionId: opts.afterSectionId, position: opts.position },
    };
    return await postProposal(siteUrl, token, body);
  }
  return await mcpCall<unknown>(siteUrl, token, "creed_reorder_section", { sectionId: opts.sectionId, afterSectionId: opts.afterSectionId, position: opts.position, reason: opts.reason }, opts.agent);
}

// Fallback markdown -> sections parser (mirrors packages/creed-core/creed-markdown.ts: parseCreedMarkdown)
function parseMarkdownSections(markdown: string): CreedSection[] {
  const normalized = markdown.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  // Remove the private guidance block if present (after END USER CREED DATA)
  const withoutPrivate = normalized.split("<!-- PRIVATE CREED GUIDANCE")[0].trim();
  const headingMatches = Array.from(withoutPrivate.matchAll(/^##\s+(.+)$/gm));
  return headingMatches.map((match, index) => {
    const name = match[1]?.trim() || `Section ${index + 1}`;
    const start = (match.index ?? 0) + match[0].length;
    const end = headingMatches[index + 1]?.index ?? withoutPrivate.length;
    let body = withoutPrivate.slice(start, end).trim();
    // Extract accent from <!-- creed:accent=... --> comment
    let accent = "custom";
    const accentMatch = body.match(/<!--\s*creed:accent=([a-z-]+)\s*-->/);
    if (accentMatch && accentMatch[1]) accent = accentMatch[1];
    // Clean comments from body for display
    body = body.replace(/<!--[^>]*-->/g, "").trim();
    // Skip the private guidance section itself if it leaked through
    if (name.toLowerCase().includes("private guidance")) return null as unknown as CreedSection;
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || `section-${index + 1}`;
    return {
      id,
      name,
      kind: "rich-text",
      accent,
      content: body,
    };
  }).filter(Boolean) as CreedSection[];
}

// Direct HTTP proposal/write path (for PAT tokens that don't go through MCP)
export async function postProposal(siteUrl: string, token: string, body: Record<string, unknown>) {
  const res = await apiFetch(siteUrl, "/api/creed/proposals", {
    method: "POST",
    token,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Proposal failed (${res.status}): ${t.slice(0, 600)}`);
  }
  return res.json().catch(() => ({}));
}

export async function postDirectWrite(siteUrl: string, token: string, body: Record<string, unknown>) {
  const res = await apiFetch(siteUrl, "/api/creed/write", {
    method: "POST",
    token,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Direct write failed (${res.status}): ${t.slice(0, 600)}`);
  }
  return res.json().catch(() => ({}));
}

// App session API (requires cookie, not PAT) — only works when running against local dev with session
export async function fetchAppState(siteUrl: string, token?: string) {
  // Try with PAT token via MCP first — app state route requires requireApiAuth (session cookie)
  // So we expose mcp health/status via app route that doesn't require cookie? We'll use mcpCall
  return null;
}
