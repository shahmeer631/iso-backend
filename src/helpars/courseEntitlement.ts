import prisma from "../shared/prisma";
import { userHasFeatureAccess } from "./effectiveAccess";
import { FEATURE_COURSES } from "./planFeatures";
import { autoEnrollPublishedCourses } from "./autoEnrollCourses";
import {
  decideCourseAccess,
  type CourseAccessDecision,
} from "./courseAccessPolicy";

export {
  decideCourseAccess,
  type CourseAccessDecision,
  type CourseAccessDenyReason,
  type CourseAccessSource,
} from "./courseAccessPolicy";

function logAccessDenied(
  userId: string | null,
  courseId: string | null,
  decision: CourseAccessDecision,
) {
  console.info(
    JSON.stringify({
      evt: "course_access_denied",
      userId: userId || null,
      courseId: courseId || null,
      source: decision.source,
      reason: decision.reason || "NO_ENTITLEMENT",
      checked: ["plan_courses", "enrollment"],
    }),
  );
}

/** Whether this user may open paid lesson content for a specific course. */
export async function resolveCourseAccess(
  userId: string | null | undefined,
  courseId: string | null | undefined,
): Promise<CourseAccessDecision> {
  if (!userId) {
    const decision = decideCourseAccess({
      hasUser: false,
      isSuperAdmin: false,
      hasCoursesFeature: false,
      isEnrolledInCourse: false,
    });
    logAccessDenied(null, courseId || null, decision);
    return decision;
  }

  if (!courseId) {
    const decision: CourseAccessDecision = {
      allowed: false,
      source: "none",
      reason: "MISSING_COURSE_ID",
    };
    logAccessDenied(userId, null, decision);
    return decision;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });

  const isSuperAdmin = user?.role === "SUPER_ADMIN";
  const hasCoursesFeature = isSuperAdmin
    ? true
    : await userHasFeatureAccess(userId, FEATURE_COURSES);

  let isEnrolledInCourse = false;
  if (!isSuperAdmin && !hasCoursesFeature) {
    const enrollment = await prisma.enrollment.findFirst({
      where: { userId, courseId },
      select: { id: true },
    });
    isEnrolledInCourse = Boolean(enrollment);
  }

  const decision = decideCourseAccess({
    hasUser: true,
    isSuperAdmin,
    hasCoursesFeature,
    isEnrolledInCourse,
  });

  if (!decision.allowed) {
    logAccessDenied(userId, courseId, decision);
  }

  return decision;
}

/** Backfill catalog enrollments for COURSES-entitled accounts (idempotent). */
export async function ensurePublishedCourseEnrollments(
  userId: string,
): Promise<number> {
  const entitled = await userHasFeatureAccess(userId, FEATURE_COURSES);
  if (!entitled) return 0;
  return autoEnrollPublishedCourses(prisma, userId);
}
