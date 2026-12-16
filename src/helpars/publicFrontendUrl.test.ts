import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { academyCourseHref, publicFrontendBase } from "./publicFrontendUrl";

describe("production Academy course links", () => {
  it("keeps localhost for local development", () => {
    assert.equal(
      publicFrontendBase("http://localhost:3011", "development"),
      "http://localhost:3011",
    );
  });

  it("does not emit localhost when NODE_ENV is production", () => {
    assert.equal(
      publicFrontendBase("http://localhost:3011", "production"),
      "https://isobrain.ai",
    );
    assert.equal(
      academyCourseHref("course-1", "http://localhost:3011", "production"),
      "https://isobrain.ai/en/academy/course-1",
    );
  });

  it("uses the configured production origin", () => {
    assert.equal(
      academyCourseHref("abc", "https://isobrain.ai", "production"),
      "https://isobrain.ai/en/academy/abc",
    );
  });
});
