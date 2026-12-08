/**
 * ISO Navigator locale helpers (Phase 3C-1).
 * Generate-in-locale first; Google Translate only as an English-fallback safety net.
 */

import {
  AppLocale,
  buildLocaleOutputInstructions,
  isAppLocale,
  localeToAiLanguage,
  resolveAiLanguage,
} from "../../../helpars/locales";
import { translateText } from "../../../helpars/translationService";

/** Map AI language display name → app locale code (unsupported → null). */
export function aiLanguageToAppLocale(language: string): AppLocale | null {
  const lang = String(language || "").trim().toLowerCase();
  if (!lang) return null;
  if (lang === "english" || lang === "en") return "en";
  if (lang.startsWith("span") || lang === "es") return "es";
  if (lang.startsWith("arab") || lang === "ar") return "ar";
  if (lang.startsWith("fr")) return "fr";
  if (lang.startsWith("it")) return "it";
  if (lang.startsWith("hin") || lang === "hi") return "hi";
  if (isAppLocale(lang)) return lang;
  const base = lang.split(/[-_]/)[0];
  if (isAppLocale(base)) return base;
  return null;
}

/**
 * Stronger Navigator-specific generate-in-locale block.
 * Covers all user-facing report sections while preserving ISO identifiers / schema.
 */
export function buildNavigatorLocaleOutputInstructions(language: string): string {
  const lang = String(language || "English").trim() || "English";
  const shared = buildLocaleOutputInstructions(lang);
  return [
    shared,
    `NAVIGATOR OUTPUT LANGUAGE: Produce the entire user-facing Navigator package in ${lang}.`,
    "This includes: operational profile / organization-facing wording, context and sector analysis prose, applicable regulatory considerations narratives, ISO standard recommendation explanations, implementation guidance, management-system analysis, strategic intent and purpose narratives, plain-language summaries, checklists, pitfalls, and daily usability text.",
    "Keep exact H2/H3 heading schema in English as required by the API contract (## 1. Documented Information Template, ## 2. Implementation Guidance Package, ## 3. Daily Usability & Operational Tools, and the mandated ### subheadings).",
    "Do not invent translated ISO requirements. Preserve shall/should/may meaning. Keep mandatory vs recommended distinctions clear.",
    "Preserve ISO standard names/numbers, clause identifiers, document codes, URLs, and source references in their original form.",
    "Do not translate JSON keys, taxonomy enum values, or machine-readable identifiers.",
  ].join("\n");
}

/**
 * True when prose still looks primarily English (safe MT trigger).
 * Avoids re-translating already-localized French/Spanish/Italian/etc. Latin-script output.
 */
export function looksLikeEnglishMarkdown(content: string): boolean {
  const text = String(content || "").trim();
  if (text.length < 40) return false;

  const nonLatin = (text.match(/[\u0600-\u06FF\u0900-\u097F]/g) || []).length;
  if (nonLatin > 40) return false;

  const sample = text.slice(0, 2500).toLowerCase();
  const count = (re: RegExp) => (sample.match(re) || []).length;

  const english = count(
    /\b(the|and|of|to|for|with|this|that|shall|must|should|organization|requirement|documented|information|implementation|guidance|process|control|clause)\b/g,
  );
  const french = count(
    /\b(les|des|une|pour|avec|dans|cette|être|exigences?|organisation|information\s+documentée|mise\s+en\s+œuvre|doit|devrait)\b/g,
  );
  const spanish = count(
    /\b(los|las|una|para|con|esta|organización|requisitos?|información\s+documentada|implementación|debe|debería)\b/g,
  );
  const italian = count(
    /\b(gli|delle|una|per|con|questa|organizzazione|requisiti|informazioni\s+documentate|attuazione|deve|dovrebbe)\b/g,
  );
  const hindiLatin = count(
    /\b(aur|ke|ki|ka|mein|hai|hain|sangathan|pranali|anupalan)\b/g,
  );

  const other = french + spanish + italian + hindiLatin;
  if (other >= 4 && other >= Math.max(3, Math.floor(english * 0.45))) {
    return false;
  }
  return english >= 8;
}

export async function maybeTranslateNavigatorMarkdown(
  content: string,
  language: string,
): Promise<{ text: string; translated: boolean }> {
  const lang = String(language || "English").trim();
  const locale = aiLanguageToAppLocale(lang);
  if (!content?.trim() || !locale || locale === "en") {
    return { text: content, translated: false };
  }
  // Only MT when upstream still looks English — never double-translate localized Latin prose.
  if (!looksLikeEnglishMarkdown(content)) {
    return { text: content, translated: false };
  }

  const translated = await translateText({
    text: content.slice(0, 4500),
    targetLocale: locale,
    sourceLocale: "en",
    contentType: "ai_markdown",
  });
  if (translated.translated) {
    return { text: translated.text, translated: true };
  }
  return { text: content, translated: false };
}

const NAVIGATOR_PROSE_FIELDS = [
  "content",
  "documented_template",
  "implementation_guidance",
  "daily_usability",
  "purpose_strategic_intent",
  "rollout_checklist",
  "prerequisite_dependencies",
  "critical_success_factors",
  "common_pitfalls",
  "executive_summary",
  "process_sipoc",
  "escalation_thresholds",
  "associated_forms_records",
] as const;

/**
 * Apply English→locale MT fallback only to prose fields that still look English.
 * Skips identifiers already held in metadata (ISO titles, clauses, sources).
 */
export async function applyNavigatorLocaleFallback<T extends Record<string, any>>(
  doc: T,
  language: string,
): Promise<T> {
  const lang = resolveAiLanguage({ language });
  if (!lang || aiLanguageToAppLocale(lang) === "en") return doc;

  const next: Record<string, any> = { ...doc };
  for (const field of NAVIGATOR_PROSE_FIELDS) {
    const value = next[field];
    if (typeof value !== "string" || !value.trim()) continue;
    const result = await maybeTranslateNavigatorMarkdown(value, lang);
    if (result.translated) next[field] = result.text;
  }
  return next as T;
}

export function resolveNavigatorAiLanguage(payload: {
  language?: unknown;
  locale?: unknown;
  preferredLanguage?: unknown;
}): string {
  return resolveAiLanguage(payload);
}

export { localeToAiLanguage };
