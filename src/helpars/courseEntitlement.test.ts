import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decideCourseAccess } from "./courseAccessPolicy";

const isFreeLessonRank = (rank: number) =>
  Number.isFinite(rank) && rank >= 1 && rank <= 2;

function lessonAllowed(opts: {
  hasUser: boolean;
  isSuperAdmin: boolean;
  hasCoursesFeature: boolean;
  isEnrolledInCourse: boolean;
  rank: number;
}) {
  const entitlement = decideCourseAccess(opts);
  if (entitlement.allowed) return { allowed: true, source: entitlement.source };
  return {
    allowed: isFreeLessonRank(opts.rank),
    source: entitlement.source,
  };
}

describe("unified course access resolution", () => {
  it("paid offer (COURSES / Academy plan) unlocks protected lessons", () => {
    const decision = lessonAllowed({
      hasUser: true,
      isSuperAdmin: false,
      hasCoursesFeature: true,
      isEnrolledInCourse: false,
      rank: 3,
    });
    assert.equal(decision.allowed, true);
    assert.equal(decision.source, "plan_courses");
  });

  it("manual admin enrollment unlocks that course without a COURSES flag", () => {
    const decision = lessonAllowed({
      hasUser: true,
      isSuperAdmin: false,
      hasCoursesFeature: false,
      isEnrolledInCourse: true,
      rank: 5,
    });
    assert.equal(decision.allowed, true);
    assert.equal(decision.source, "enrollment");
  });

  it("does not unlock another customer's course via enrollment", () => {
    const otherCustomer = lessonAllowed({
      hasUser: true,
      isSuperAdmin: false,
      hasCoursesFeature: false,
      isEnrolledInCourse: false,
      rank: 3,
    });
    assert.equal(otherCustomer.allowed, false);
    assert.equal(otherCustomer.source, "none");
  });

  it("anonymous / unpaid users only get the first two preview lessons", () => {
    const preview = lessonAllowed({
      hasUser: false,
      isSuperAdmin: false,
      hasCoursesFeature: false,
      isEnrolledInCourse: false,
      rank: 2,
    });
    const locked = lessonAllowed({
      hasUser: false,
      isSuperAdmin: false,
      hasCoursesFeature: false,
      isEnrolledInCourse: false,
      rank: 3,
    });
    assert.equal(preview.allowed, true);
    assert.equal(locked.allowed, false);
  });

  it("pending payment (no user entitlement) does not grant paid lessons", () => {
    const decision = decideCourseAccess({
      hasUser: true,
      isSuperAdmin: false,
      hasCoursesFeature: false,
      isEnrolledInCourse: false,
    });
    assert.equal(decision.allowed, false);
    assert.equal(decision.reason, "NO_ENTITLEMENT");
  });

  it("existing enrolled customers retain access", () => {
    const decision = decideCourseAccess({
      hasUser: true,
      isSuperAdmin: false,
      hasCoursesFeature: true,
      isEnrolledInCourse: true,
    });
    assert.equal(decision.allowed, true);
    assert.equal(decision.source, "plan_courses");
  });
});
