/**
 * ISO Library Chat locale helpers (Phase 3C-4).
 * Generate-in-locale first; Google Translate only as English-fallback safety net.
 * Citations / document IDs / clause refs must never be rewritten by MT.
 */

import { buildLocaleOutputInstructions, resolveAiLanguage } from "../../../helpars/locales";
import { translateText } from "../../../helpars/translationService";
import {
  aiLanguageToAppLocale,
  looksLikeEnglishMarkdown,
} from "./navigatorLocale";

export function buildLibraryChatLocaleOutputInstructions(language: string): string {
  const lang = String(language || "English").trim() || "English";
  const shared = buildLocaleOutputInstructions(lang);
  return [
    shared,
    `LIBRARY CHAT OUTPUT LANGUAGE: Write all user-facing Library Chat narrative in ${lang}.`,
    "This includes: main answers, follow-ups, explanations, summaries, recommendations, study questions, clarifications, and AI-generated insufficiency explanations.",
    "When quoting original ISO / document text (often English), keep the quotation in its original language and explain its meaning in the selected language.",
    "Preserve original document titles, source names, document IDs, page/clause references, URLs, citation identifiers, and retrieved source metadata in their original form.",
    "Never fabricate translated quotations or citations. Never invent clauses, page numbers, or mandatory documents.",
    "Do not translate JSON keys or machine-readable identifiers.",
  ].join("\n");
}

export function buildLibraryChatLocaleInstruction(language: string): string {
  const lang = String(language || "English").trim() || "English";
  if (lang.toLowerCase() === "english" || lang.toLowerCase() === "en") {
    return "LANGUAGE: Respond in English.";
  }
  return [
    `LANGUAGE: Write all user-facing Library Chat answer prose in ${lang}.`,
    "Keep original source quotations in their original language when quoting; explain them in the selected language.",
    "Preserve document titles, source names, document IDs, page/clause references, URLs, and citation identifiers.",
    "Do not fabricate translated quotations or citations.",
  ].join(" ");
}

export async function maybeTranslateLibraryChatMarkdown(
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

/**
 * Translate Library Chat prose only. Never rewrites `sources` citation arrays.
 */
export async function applyLibraryChatLocaleFallback<
  T extends Record<string, any>,
>(payload: T, language: string): Promise<T> {
  const lang = resolveAiLanguage({ language });
  if (!lang || aiLanguageToAppLocale(lang) === "en") return payload;

  const next: Record<string, any> = { ...payload };
  const sourcesSnapshot = Array.isArray(next.sources) ? [...next.sources] : next.sources;

  if (typeof next.response === "string" && next.response.trim()) {
    const result = await maybeTranslateLibraryChatMarkdown(next.response, lang);
    if (result.translated) next.response = result.text;
  }

  if (Array.isArray(next.suggested_followups)) {
    next.suggested_followups = await Promise.all(
      next.suggested_followups.map(async (q: unknown) => {
        if (typeof q !== "string" || !q.trim()) return q;
        const result = await maybeTranslateLibraryChatMarkdown(q, lang);
        return result.translated ? result.text : q;
      }),
    );
  }

  if (sourcesSnapshot !== undefined) next.sources = sourcesSnapshot;
  return next as T;
}

export function resolveLibraryChatAiLanguage(payload: {
  language?: unknown;
  locale?: unknown;
  preferredLanguage?: unknown;
  context?: unknown;
}): string {
  const fromTop = resolveAiLanguage(payload);
  if (fromTop && fromTop !== "English") return fromTop;
  const ctx =
    payload.context && typeof payload.context === "object"
      ? (payload.context as Record<string, unknown>)
      : {};
  return resolveAiLanguage({
    language: ctx.language ?? payload.language,
    locale: ctx.locale ?? payload.locale,
    preferredLanguage: ctx.preferredLanguage,
  });
}

export { aiLanguageToAppLocale, looksLikeEnglishMarkdown };
