/**
 * Universal Ask / AI Assistant locale helpers (Phase 3C-4).
 * Generate-in-locale first; Google Translate only as English-fallback safety net.
 */

import { buildLocaleOutputInstructions, resolveAiLanguage } from "../../../helpars/locales";
import { translateText } from "../../../helpars/translationService";
import {
  aiLanguageToAppLocale,
  looksLikeEnglishMarkdown,
} from "./navigatorLocale";

export function buildAssistantLocaleOutputInstructions(language: string): string {
  const lang = String(language || "English").trim() || "English";
  const shared = buildLocaleOutputInstructions(lang);
  return [
    shared,
    `ASK AI OUTPUT LANGUAGE: Write all user-facing Ask AI / Universal Ask responses in ${lang}.`,
    "This includes: main answers, follow-ups, explanations, summaries, recommendations, clarification questions, and AI-generated error/insufficiency explanations.",
    "When quoting source material that is originally in another language (commonly English ISO text), keep the quotation in its original language and explain its meaning in the selected language.",
    "Preserve ISO standard names/numbers, clause identifiers, page references, document titles used as citations, URLs, and source list entries in their original form.",
    "Do not fabricate translated quotations or invent citations. Do not invent ISO requirements.",
    "Do not translate JSON keys or machine-readable identifiers.",
  ].join("\n");
}

export function buildAssistantChatLocaleInstruction(language: string): string {
  const lang = String(language || "English").trim() || "English";
  if (lang.toLowerCase() === "english" || lang.toLowerCase() === "en") {
    return "LANGUAGE: Respond in English.";
  }
  return [
    `LANGUAGE: Write all user-facing Ask AI answer prose in ${lang}.`,
    "Keep original source quotations in their original language when quoting; explain them in the selected language.",
    "Preserve ISO identifiers, clause numbers, page references, document titles used as citations, and URLs.",
    "Do not fabricate translated quotations or citations.",
  ].join(" ");
}

export async function maybeTranslateAssistantMarkdown(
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
 * Translate assistant prose only. Never rewrites `sources` citation arrays.
 */
export async function applyAssistantLocaleFallback<T extends Record<string, any>>(
  payload: T,
  language: string,
): Promise<T> {
  const lang = resolveAiLanguage({ language });
  if (!lang || aiLanguageToAppLocale(lang) === "en") return payload;

  const next: Record<string, any> = { ...payload };
  const sourcesSnapshot = Array.isArray(next.sources) ? [...next.sources] : next.sources;

  if (typeof next.response === "string" && next.response.trim()) {
    const result = await maybeTranslateAssistantMarkdown(next.response, lang);
    if (result.translated) next.response = result.text;
  }

  if (Array.isArray(next.suggested_followups)) {
    next.suggested_followups = await Promise.all(
      next.suggested_followups.map(async (q: unknown) => {
        if (typeof q !== "string" || !q.trim()) return q;
        const result = await maybeTranslateAssistantMarkdown(q, lang);
        return result.translated ? result.text : q;
      }),
    );
  }

  // Restore citations exactly — never MT source identifiers
  if (sourcesSnapshot !== undefined) next.sources = sourcesSnapshot;
  return next as T;
}

export function resolveAssistantAiLanguage(payload: {
  language?: unknown;
  locale?: unknown;
  preferredLanguage?: unknown;
}): string {
  return resolveAiLanguage(payload);
}

export { aiLanguageToAppLocale, looksLikeEnglishMarkdown };
