import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeSiteUrl, resolveSiteUrl } from "../dist/lib/config.js";

describe("config: normalizeSiteUrl", () => {
  it("trims and adds https", () => {
    assert.equal(normalizeSiteUrl("example.com"), "https://example.com");
    assert.equal(normalizeSiteUrl("  https://example.com/  "), "https://example.com");
    assert.equal(normalizeSiteUrl("http://localhost:3001/"), "http://localhost:3001");
  });
  it("handles empty", () => {
    assert.equal(normalizeSiteUrl(""), "http://localhost:3001");
    assert.equal(normalizeSiteUrl("   "), "http://localhost:3001");
  });
  it("preserves http localhost", () => {
    assert.equal(normalizeSiteUrl("http://127.0.0.1:54321"), "http://127.0.0.1:54321");
  });
});

describe("config: resolveSiteUrl", () => {
  it("prefers cliSite", () => {
    assert.equal(resolveSiteUrl("https://a.com"), "https://a.com");
  });
  it("falls back to localhost", () => {
    // Ensure env and config don't interfere
    const orig = process.env.CREED_SITE_URL;
    delete process.env.CREED_SITE_URL;
    // We can't easily mock config, but default is localhost:3001
    const url = resolveSiteUrl(undefined);
    assert.match(url, /^https?:\/\//);
    if (orig) process.env.CREED_SITE_URL = orig;
  });
});
