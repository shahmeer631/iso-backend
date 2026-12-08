/**
 * Canonical locale contract for ISOBrain.AI (backend).
 * Keep in sync with frontend `lib/i18n/locales.ts` and dashboard `lib/locales.ts`.
 *
 * Locale precedence for AI / dynamic content (Phase 3B):
 * 1. Explicit body `language` (non-empty string) — highest; preserves endpoint contracts
 * 2. Explicit body `locale` or `preferredLanguage`
 * 3. `X-Locale` request header
 * 4. `Accept-Language` request header (first supported tag)
 * 5. Default `en`
 *
 * Unsupported or arbitrary locale values never pass through; they fall back to `en`.
 */

export const SUPPORTED_LOCALES = ["en", "es", "ar", "fr", "it", "hi"] as const;

export type AppLocale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: AppLocale = "en";

export const RTL_LOCALES: readonly AppLocale[] = ["ar"];

export const LOCALE_AI_LANGUAGE: Record<AppLocale, string> = {
  en: "English",
  es: "Spanish",
  ar: "Arabic",
  fr: "French",
  it: "Italian",
  hi: "Hindi",
};

/** BCP-47 / Google Translate target codes */
export const LOCALE_GOOGLE_TARGET: Record<AppLocale, string> = {
  en: "en",
  es: "es",
  ar: "ar",
  fr: "fr",
  it: "it",
  hi: "hi",
};

/** Minimal request shape for locale resolution (Express-compatible). */
export type LocaleRequestLike = {
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, unknown>;
  body?: unknown;
};

export function isAppLocale(value: unknown): value is AppLocale {
  return (
    typeof value === "string" &&
    (SUPPORTED_LOCALES as readonly string[]).includes(value)
  );
}

export function normalizeLocale(value: unknown): AppLocale {
  if (isAppLocale(value)) return value;
  if (typeof value === "string") {
    const base = value.toLowerCase().split("-")[0];
    if (isAppLocale(base)) return base;
  }
  return DEFAULT_LOCALE;
}

/**
 * Parse a single locale token into a supported AppLocale, or null if unsupported.
 * Accepts `fr`, `fr-FR`, `FR_FR`. Does not default to `en` — callers decide fallback.
 */
export function parseSupportedLocale(value: unknown): AppLocale | null {
  if (typeof value !== "string") return null;
  const raw = value.trim().toLowerCase().replace(/_/g, "-");
  if (!raw) return null;
  // Ignore weight / extra params if a bare tag somehow includes them
  const tag = raw.split(",")[0]?.split(";")[0]?.trim() || "";
  if (!tag) return null;
  if (isAppLocale(tag)) return tag;
  const base = tag.split("-")[0];
  if (isAppLocale(base)) return base;
  return null;
}

/** First supported locale from an Accept-Language header, or null. */
export function parseAcceptLanguageHeader(header: unknown): AppLocale | null {
  const raw = Array.isArray(header) ? header[0] : header;
  if (typeof raw !== "string" || !raw.trim()) return null;
  for (const part of raw.split(",")) {
    const tag = part.split(";")[0]?.trim();
    const locale = parseSupportedLocale(tag);
    if (locale) return locale;
  }
  return null;
}

function headerValue(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(direct)) return direct[0];
  if (typeof direct === "string") return direct;
  // Express lowercases header keys; also try common casings
  const lower = name.toLowerCase();
  for (const [key, val] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return Array.isArray(val) ? val[0] : val;
    }
  }
  return undefined;
}

/**
 * Resolve the active app locale from request headers only.
 * Does not read body fields — use {@link applyRequestLocaleToBody} for full precedence.
 */
export function resolveRequestLocale(req: LocaleRequestLike): AppLocale {
  const xLocale = headerValue(req.headers, "x-locale");
  const fromX = parseSupportedLocale(xLocale);
  if (fromX) return fromX;

  const accept = headerValue(req.headers, "accept-language");
  const fromAccept = parseAcceptLanguageHeader(accept);
  if (fromAccept) return fromAccept;

  return DEFAULT_LOCALE;
}

/**
 * Locale for translation-on-read content APIs (Academy courses/lessons/etc.).
 * Precedence: query `locale`/`lang` → {@link resolveRequestLocale} → `en`.
 * Invalid query values are ignored (do not pass through).
 */
export function resolveContentRequestLocale(req: LocaleRequestLike): AppLocale {
  const q = req.query || {};
  const fromQuery =
    parseSupportedLocale(q.locale) || parseSupportedLocale(q.lang);
  if (fromQuery) return fromQuery;
  return resolveRequestLocale(req);
}

/** True when the body already carries an explicit language/locale contract field. */
export function bodyHasExplicitLocale(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const b = body as Record<string, unknown>;
  if (String(b.language ?? "").trim()) return true;
  if (String(b.locale ?? "").trim()) return true;
  if (String(b.preferredLanguage ?? "").trim()) return true;
  return false;
}

/**
 * Merge header-derived locale into a request body without overwriting explicit
 * body `language` / `locale` / `preferredLanguage` (preserves endpoint contracts).
 *
 * When injecting from headers, sets both `locale` (app code) and `language`
 * (AI display name) so existing `resolveAiLanguage` call sites keep working.
 */
export function applyRequestLocaleToBody<T extends Record<string, unknown>>(
  req: LocaleRequestLike,
  body: T,
): T & { locale?: string; language?: string } {
  if (bodyHasExplicitLocale(body)) {
    return body;
  }
  const locale = resolveRequestLocale(req);
  return {
    ...body,
    locale,
    language: localeToAiLanguage(locale),
  };
}

export function isRtlLocale(locale: string): boolean {
  return (RTL_LOCALES as readonly string[]).includes(normalizeLocale(locale));
}

export function localeToAiLanguage(locale: string): string {
  return LOCALE_AI_LANGUAGE[normalizeLocale(locale)];
}

export function resolveAiLanguage(input: {
  language?: unknown;
  locale?: unknown;
  preferredLanguage?: unknown;
}): string {
  const language = String(input.language || "").trim();
  if (language) {
    if (isAppLocale(language.toLowerCase())) {
      return localeToAiLanguage(language.toLowerCase());
    }
    return language;
  }
  const locale = input.locale ?? input.preferredLanguage;
  if (locale) return localeToAiLanguage(String(locale));
  return LOCALE_AI_LANGUAGE.en;
}

export function buildLocaleOutputInstructions(language: string): string {
  const lang = String(language || "English").trim() || "English";
  return [
    `LANGUAGE: Write all user-facing content in ${lang}.`,
    "Keep technical meaning accurate for ISO/compliance use.",
    "Preserve ISO standard identifiers, clause numbers, acronyms, and official document references in their original form.",
    "Do not translate JSON keys, code, database field names, or machine-readable identifiers.",
    "Do not unnecessarily mix English with the selected language except for unavoidable technical terms.",
    "Preserve the required output structure and heading schema exactly.",
  ].join("\n");
}
