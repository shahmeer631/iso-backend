/**
 * Canonical plan feature flags stored on Plan.features / effectiveAccess.
 * Admin UI historically saved display labels ("Academy") while authorization
 * checks the schema tokens ("COURSES"). Normalize both sides.
 */

export const FEATURE_LIBRARY = "LIBRARY";
export const FEATURE_MASTERY_LAB = "MASTERY_LAB";
export const FEATURE_AI_ASSISTANT = "AI_ASSISTANT";
export const FEATURE_COURSES = "COURSES";
export const FEATURE_PRIORITY_SUPPORT = "PRIORITY_SUPPORT";

const CANONICAL_FEATURES = new Set([
  FEATURE_LIBRARY,
  FEATURE_MASTERY_LAB,
  FEATURE_AI_ASSISTANT,
  FEATURE_COURSES,
  FEATURE_PRIORITY_SUPPORT,
]);

function compactKey(raw: string): string {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Map a stored plan feature (token or admin label) to a canonical flag.
 * Unknown values are returned uppercased so custom flags still match.
 */
export function normalizePlanFeature(raw: string | null | undefined): string {
  const key = compactKey(String(raw || ""));
  if (!key) return "";

  if (CANONICAL_FEATURES.has(key)) return key;

  if (
    key === "ACADEMY" ||
    key === "ACADEMY_ACCESS" ||
    key === "COURSE" ||
    key === "COURSE_ACCESS" ||
    key === "COURSES_ACCESS" ||
    key === "ISO_ACADEMY"
  ) {
    return FEATURE_COURSES;
  }

  if (key === "LIBRARY_ACCESS" || key === "ISO_LIBRARY") {
    return FEATURE_LIBRARY;
  }

  if (
    key === "ISO_MASTERY_LAB" ||
    key === "MASTERY" ||
    key === "MASTERYLAB" ||
    key === "MASTERY_LAB_ACCESS"
  ) {
    return FEATURE_MASTERY_LAB;
  }

  if (key === "AI" || key === "AIASSISTANT" || key === "AI_ASSISTANT_ACCESS") {
    return FEATURE_AI_ASSISTANT;
  }

  if (key === "PRIORITY" || key === "PRIORITYSUPPORT") {
    return FEATURE_PRIORITY_SUPPORT;
  }

  return key;
}

export function normalizePlanFeatures(
  features: string[] | null | undefined,
): string[] {
  const out = new Set<string>();
  for (const raw of features || []) {
    const key = normalizePlanFeature(raw);
    if (key) out.add(key);
  }
  return Array.from(out);
}

export function featuresInclude(
  features: string[] | null | undefined,
  needed: string | string[],
): boolean {
  const have = new Set(normalizePlanFeatures(features));
  const want = Array.isArray(needed) ? needed : [needed];
  return want.some((flag) => have.has(normalizePlanFeature(flag)));
}

export function planIncludesCourses(
  features: string[] | null | undefined,
): boolean {
  return featuresInclude(features, FEATURE_COURSES);
}
