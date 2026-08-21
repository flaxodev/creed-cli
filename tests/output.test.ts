import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { truncate, heading, dim } from "../dist/utils/output.js";

describe("output helpers", () => {
  it("truncate", () => {
    assert.equal(truncate("hello", 10), "hello");
    assert.equal(truncate("hello world", 5), "hell…");
  });
  it("heading returns string", () => {
    assert.equal(typeof heading("test"), "string");
    assert.equal(typeof dim("test"), "string");
  });
});
