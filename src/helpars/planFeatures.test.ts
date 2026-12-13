import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FEATURE_COURSES,
  FEATURE_LIBRARY,
  featuresInclude,
  normalizePlanFeature,
  normalizePlanFeatures,
  planIncludesCourses,
} from "./planFeatures";

describe("plan feature aliases", () => {
  it("maps admin Academy labels to COURSES", () => {
    assert.equal(normalizePlanFeature("Academy"), FEATURE_COURSES);
    assert.equal(normalizePlanFeature("Academy Access"), FEATURE_COURSES);
    assert.equal(normalizePlanFeature("Course Access"), FEATURE_COURSES);
    assert.equal(normalizePlanFeature("COURSES"), FEATURE_COURSES);
    assert.equal(normalizePlanFeature("Library Access"), FEATURE_LIBRARY);
  });

  it("treats Academy plans as course-entitled (paid offer)", () => {
    assert.equal(planIncludesCourses(["Academy"]), true);
    assert.equal(planIncludesCourses(["LIBRARY", "Academy"]), true);
    assert.equal(planIncludesCourses(["Library Access", "ISO Mastery Lab"]), false);
  });

  it("matches needed COURSES against stored Academy", () => {
    assert.equal(featuresInclude(["Academy", "AI Assistant"], "COURSES"), true);
    assert.equal(featuresInclude(["LIBRARY"], "COURSES"), false);
    assert.equal(
      featuresInclude(normalizePlanFeatures(["Academy"]), FEATURE_COURSES),
      true,
    );
  });
});
