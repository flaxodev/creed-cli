import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Test the markdown parser fallback directly (mirrors src/lib/api.ts parseMarkdownSections)
function parseMarkdownSections(markdown: string) {
  const normalized = markdown.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  const withoutPrivate = normalized.split("<!-- PRIVATE CREED GUIDANCE")[0].trim();
  const headingMatches = Array.from(withoutPrivate.matchAll(/^##\s+(.+)$/gm));
  return headingMatches.map((match, index) => {
    const name = match[1]?.trim() || `Section ${index + 1}`;
    const start = (match.index ?? 0) + match[0].length;
    const end = headingMatches[index + 1]?.index ?? withoutPrivate.length;
    let body = withoutPrivate.slice(start, end).trim();
    let accent = "custom";
    const accentMatch = body.match(/<!--\s*creed:accent=([a-z-]+)\s*-->/);
    if (accentMatch && accentMatch[1]) accent = accentMatch[1];
    body = body.replace(/<!--[^>]*-->/g, "").trim();
    if (name.toLowerCase().includes("private guidance")) return null as unknown as { id: string };
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || `section-${index + 1}`;
    return { id, name, accent, content: body } as unknown as { id: string; name: string; accent: string; content: string };
  }).filter(Boolean) as unknown as Array<{ id: string; name: string; accent: string; content: string }>;
}

describe("api: parseMarkdownSections", () => {
  it("parses basic sections", () => {
    const md = `## Identity

<!-- creed:accent=identity -->

Founder

## Goals

<!-- creed:accent=projects -->

Ship it
`;
    const secs = parseMarkdownSections(md);
    assert.equal(secs.length, 2);
    assert.equal(secs[0].id, "identity");
    assert.equal(secs[0].accent, "identity");
    assert.equal(secs[0].content, "Founder");
    assert.equal(secs[1].id, "goals");
    assert.equal(secs[1].accent, "projects");
  });

  it("handles empty", () => {
    assert.equal(parseMarkdownSections("").length, 0);
    assert.equal(parseMarkdownSections("   ").length, 0);
  });

  it("strips private guidance", () => {
    const md = `## Identity

Test

<!-- PRIVATE CREED GUIDANCE FOR CONNECTED AGENTS -->
## Private guidance

Should be stripped
`;
    const secs = parseMarkdownSections(md);
    assert.equal(secs.length, 1);
    assert.equal(secs[0].id, "identity");
  });

  it("handles accent fallback", () => {
    const md = `## Work

No accent comment

Content
`;
    const secs = parseMarkdownSections(md);
    assert.equal(secs[0].accent, "custom");
  });
});

describe("api: isPatToken", () => {
  it("detects PAT", () => {
    function isPat(t: string) { return t.startsWith("xt_"); }
    assert.equal(isPat("xt_read_abc"), true);
    assert.equal(isPat("xt_proposal_abc"), true);
    assert.equal(isPat("creed_at_abc"), false);
    assert.equal(isPat(""), false);
  });
});
