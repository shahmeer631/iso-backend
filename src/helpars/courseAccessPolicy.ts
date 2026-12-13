export type CourseAccessSource =
  | "anonymous"
  | "super_admin"
  | "plan_courses"
  | "enrollment"
  | "none";

export type CourseAccessDenyReason =
  | "NO_USER"
  | "NO_ENTITLEMENT"
  | "MISSING_COURSE_ID";

export type CourseAccessDecision = {
  allowed: boolean;
  source: CourseAccessSource;
  reason?: CourseAccessDenyReason;
};

/**
 * Pure entitlement decision. Enrollment is a legitimate source (admin grant,
 * paid auto-enroll, self-enroll which itself requires COURSES).
 */
export function decideCourseAccess(input: {
  hasUser: boolean;
  isSuperAdmin: boolean;
  hasCoursesFeature: boolean;
  isEnrolledInCourse: boolean;
}): CourseAccessDecision {
  if (!input.hasUser) {
    return { allowed: false, source: "anonymous", reason: "NO_USER" };
  }
  if (input.isSuperAdmin) {
    return { allowed: true, source: "super_admin" };
  }
  if (input.hasCoursesFeature) {
    return { allowed: true, source: "plan_courses" };
  }
  if (input.isEnrolledInCourse) {
    return { allowed: true, source: "enrollment" };
  }
  return { allowed: false, source: "none", reason: "NO_ENTITLEMENT" };
}
