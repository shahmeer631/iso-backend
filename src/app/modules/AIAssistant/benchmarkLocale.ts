/**
 * Benchmark AI locale helpers (Phase 3C-3).
 * Generate-in-locale first; Google Translate only as an English-fallback safety net.
 * Reuses English-detection helpers from Phase 3C-1 without modifying Navigator/Audit behaviour.
 */

import { buildLocaleOutputInstructions, resolveAiLanguage } from "../../../helpars/locales";
import { translateText } from "../../../helpars/translationService";
import {
  aiLanguageToAppLocale,
  looksLikeEnglishMarkdown,
} from "./navigatorLocale";

/**
 * Stronger Benchmark generate-in-locale block.
 * Covers user-facing analysis prose while preserving scores, IDs, and JSON schema.
 */
export function buildBenchmarkLocaleOutputInstructions(language: string): string {
  const lang = String(language || "English").trim() || "English";
  const shared = buildLocaleOutputInstructions(lang);
  return [
    shared,
    `BENCHMARK OUTPUT LANGUAGE: Produce all user-facing Benchmark AI narrative in ${lang}.`,
    "This includes: benchmark summaries, performance analysis prose, comparison explanations, gap analysis descriptions, recommendations, improvement opportunities, executive summaries, AI-generated insights, evidence descriptions, strength statements, OFI/NC theme narratives, and chat/follow-up answers.",
    "Do NOT translate or alter: overall_score, grade, compliance_percentage, effectiveness_percentage, clause_number, status enums, priority/risk/effort codes, isoStandardId, analysis_id, conversation_id, JSON property names, numeric values, percentages, rankings, URLs, or ISO standard identifiers.",
    "Keep scoring, calculations, ranking, and comparison logic identical regardless of language.",
    "Preserve ISO standard names/numbers, clause identifiers, and source references in their original form.",
    "Do not invent gaps, scores, or requirements. Keep mandatory vs recommended distinctions clear when describing ISO obligations.",
  ].join("\n");
}

export function buildBenchmarkChatLocaleInstruction(language: string): string {
  const lang = String(language || "English").trim() || "English";
  if (lang.toLowerCase() === "english" || lang.toLowerCase() === "en") {
    return "LANGUAGE: Respond in English.";
  }
  return [
    `LANGUAGE: Write all user-facing Benchmark AI answer prose in ${lang}.`,
    "Preserve ISO identifiers, clause numbers, scores, percentages, and machine-readable codes.",
    "Do not invent or change scores, rankings, or gap classifications.",
  ].join(" ");
}

export async function maybeTranslateBenchmarkMarkdown(
  content: string,
  language: string,
): Promise<{ text: string; translated: boolean }> {
  const lang = String(language || "English").trim();
  const locale = aiLanguageToAppLocale(lang);
  if (!content?.trim() || !locale || locale === "en") {
    return { text: content, translated: false };
  }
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

const TOP_LEVEL_PROSE_STRING_FIELDS = [
  "document_type_detected",
] as const;

const CLAUSE_PROSE_FIELDS = [
  "clause_title",
  "evidence_found",
  "gap_description",
  "recommendation",
] as const;

const GAP_PROSE_FIELDS = [
  "gap_title",
  "gap_description",
  "iso_requirement",
] as const;

const REC_PROSE_FIELDS = [
  "title",
  "description",
  "benefit_statement",
  "estimated_timeline",
] as const;

const SUGGESTION_PROSE_FIELDS = ["title", "relevance"] as const;

async function translateStringField(
  value: unknown,
  language: string,
): Promise<string | unknown> {
  if (typeof value !== "string" || !value.trim()) return value;
  const result = await maybeTranslateBenchmarkMarkdown(value, language);
  return result.translated ? result.text : value;
}

async function translateStringArray(
  values: unknown,
  language: string,
): Promise<unknown> {
  if (!Array.isArray(values)) return values;
  return Promise.all(
    values.map(async (item) => {
      if (typeof item === "string") return translateStringField(item, language);
      return item;
    }),
  );
}

async function translateObjectProseFields<T extends Record<string, any>>(
  obj: T,
  fields: readonly string[],
  language: string,
): Promise<T> {
  const next: Record<string, any> = { ...obj };
  for (const field of fields) {
    next[field] = await translateStringField(next[field], language);
  }
  return next as T;
}

/**
 * Apply English→locale MT fallback only to Benchmark prose fields.
 * Never rewrites scores, percentages, IDs, enums, or clause numbers.
 */
export async function applyBenchmarkLocaleFallback<T extends Record<string, any>>(
  doc: T,
  language: string,
): Promise<T> {
  const lang = resolveAiLanguage({ language });
  if (!lang || aiLanguageToAppLocale(lang) === "en") return doc;

  const root =
    doc?.data && typeof doc.data === "object" && !Array.isArray(doc.data)
      ? { ...doc, data: { ...(doc.data as object) } }
      : { ...doc };

  const target: Record<string, any> =
    root.data && typeof root.data === "object" ? (root.data as any) : root;

  for (const field of TOP_LEVEL_PROSE_STRING_FIELDS) {
    target[field] = await translateStringField(target[field], lang);
  }

  target.strengths = await translateStringArray(target.strengths, lang);
  target.opportunities_for_improvement = await translateStringArray(
    target.opportunities_for_improvement,
    lang,
  );
  target.common_nonconformities = await translateStringArray(
    target.common_nonconformities,
    lang,
  );

  if (Array.isArray(target.clause_compliance)) {
    target.clause_compliance = await Promise.all(
      target.clause_compliance.map((row: any) =>
        row && typeof row === "object"
          ? translateObjectProseFields(row, CLAUSE_PROSE_FIELDS, lang)
          : row,
      ),
    );
  }

  if (Array.isArray(target.identified_gaps)) {
    target.identified_gaps = await Promise.all(
      target.identified_gaps.map((row: any) =>
        row && typeof row === "object"
          ? translateObjectProseFields(row, GAP_PROSE_FIELDS, lang)
          : row,
      ),
    );
  }

  if (Array.isArray(target.recommendations)) {
    target.recommendations = await Promise.all(
      target.recommendations.map((row: any) =>
        row && typeof row === "object"
          ? translateObjectProseFields(row, REC_PROSE_FIELDS, lang)
          : row,
      ),
    );
  }

  // Suggestion payloads (iso-suggestions)
  const rootRecord = root as Record<string, any>;
  const suggestions = Array.isArray(target.suggestions)
    ? target.suggestions
    : Array.isArray(rootRecord.suggestions)
      ? rootRecord.suggestions
      : null;

  if (suggestions) {
    const enriched = await Promise.all(
      suggestions.map(async (sug: any) => {
        if (!sug || typeof sug !== "object") return sug;
        let next = await translateObjectProseFields(
          sug,
          SUGGESTION_PROSE_FIELDS,
          lang,
        );
        next.improvements = await translateStringArray(next.improvements, lang);
        next.opportunities_for_improvement = await translateStringArray(
          next.opportunities_for_improvement,
          lang,
        );
        next.common_nonconformities = await translateStringArray(
          next.common_nonconformities,
          lang,
        );
        next.potential_gaps = await translateStringArray(
          next.potential_gaps,
          lang,
        );
        if (Array.isArray(next.documents)) {
          next.documents = await Promise.all(
            next.documents.map(async (d: any) =>
              d && typeof d === "object"
                ? {
                    ...d,
                    title: await translateStringField(d.title, lang),
                  }
                : d,
            ),
          );
        }
        if (Array.isArray(next.records)) {
          next.records = await Promise.all(
            next.records.map(async (d: any) =>
              d && typeof d === "object"
                ? {
                    ...d,
                    title: await translateStringField(d.title, lang),
                  }
                : d,
            ),
          );
        }
        return next;
      }),
    );
    if (Array.isArray(target.suggestions)) target.suggestions = enriched;
    else if (Array.isArray(rootRecord.suggestions)) {
      rootRecord.suggestions = enriched;
    }
  }

  return root as T;
}

export function resolveBenchmarkAiLanguage(payload: {
  language?: unknown;
  locale?: unknown;
  preferredLanguage?: unknown;
}): string {
  return resolveAiLanguage(payload);
}

/** Compact instruction fragment appended to Benchmark context_instruction strings. */
export function appendBenchmarkLanguageToInstruction(
  baseInstruction: string,
  language: string,
): string {
  const lang = String(language || "English").trim() || "English";
  return [
    baseInstruction,
    buildBenchmarkLocaleOutputInstructions(lang),
    `Write all user-facing Benchmark narrative fields in ${lang}. Keep scores, percentages, clause numbers, status enums, IDs, and JSON keys unchanged.`,
  ]
    .filter(Boolean)
    .join("\n");
}

export { aiLanguageToAppLocale, looksLikeEnglishMarkdown };
