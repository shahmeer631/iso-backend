import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { planIncludesCourses } from "./planFeatures";

describe("planIncludesCourses", () => {
  it("returns true when COURSES is present (any case)", () => {
    assert.equal(planIncludesCourses(["LIBRARY", "COURSES"]), true);
    assert.equal(planIncludesCourses(["courses"]), true);
    assert.equal(planIncludesCourses(["Courses", "AI_ASSISTANT"]), true);
  });

  it("returns false when COURSES is missing", () => {
    assert.equal(planIncludesCourses(["LIBRARY", "MASTERY_LAB"]), false);
    assert.equal(planIncludesCourses([]), false);
    assert.equal(planIncludesCourses(undefined), false);
    assert.equal(planIncludesCourses(null), false);
  });

  it("treats admin Academy labels as COURSES for paid-offer auto-enroll", () => {
    assert.equal(planIncludesCourses(["Academy"]), true);
    assert.equal(planIncludesCourses(["Academy Access"]), true);
  });
});
