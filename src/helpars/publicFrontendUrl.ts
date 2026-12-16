/**
 * Public marketing-site origin used in Academy course links.
 * Production must not emit localhost even if FRONTEND_URL was left on a dev value.
 */
export const PRODUCTION_FRONTEND_URL = "https://isobrain.ai";

export function publicFrontendBase(
  configured: string | undefined | null,
  nodeEnv: string | undefined | null,
): string {
  const base = String(configured || PRODUCTION_FRONTEND_URL)
    .trim()
    .replace(/\/+$/, "");
  if (
    nodeEnv === "production" &&
    /localhost|127\.0\.0\.1/i.test(base)
  ) {
    return PRODUCTION_FRONTEND_URL;
  }
  return base || PRODUCTION_FRONTEND_URL;
}

export function academyCourseHref(
  courseId: string,
  configured: string | undefined | null,
  nodeEnv: string | undefined | null,
  lang = "en",
): string {
  const base = publicFrontendBase(configured, nodeEnv);
  const id = encodeURIComponent(String(courseId || "").trim());
  if (!id) return `${base}/${lang}/academy`;
  return `${base}/${lang}/academy/${id}`;
}
