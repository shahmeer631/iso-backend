/**
 * ISO Library Chat locale helpers (Phase 3C-4).
 * Generate-in-locale first; Google Translate only as English-fallback safety net.
 * Citations / document IDs / clause refs must never be rewritten by MT.
 */

import {
  buildLocaleOutputInstructions,
  normalizeLocale,
  resolveAiLanguage,
} from "../../../helpars/locales";
import { translateBatch, translateText } from "../../../helpars/translationService";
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
 * Detect short English questions, follow-up chips, or session titles (< 40 chars or
 * short single sentences) that `looksLikeEnglishMarkdown` intentionally skips.
 */
export function looksLikeEnglishShortText(content: string): boolean {
  const text = String(content || "").trim();
  if (text.length < 4) return false;
  // Non-Latin scripts (Arabic, Devanagari, CJK, Cyrillic) or accented Latin diacritics
  // indicate already-localized text (not English).
  if (/[\u0600-\u06FF\u0900-\u097F\u00C0-\u024F]/.test(text)) return false;

  const sample = text.toLowerCase();
  const frenchOrSpanishOrItalian = (
    sample.match(
      /\b(les|des|une|pour|avec|dans|cette|los|las|una|para|con|esta|como|que|gli|delle|per|questa|come|quali|cosa)\b/g,
    ) || []
  ).length;
  if (frenchOrSpanishOrItalian >= 2) return false;

  const englishSignals = (
    sample.match(
      /\b(what|how|why|which|when|where|who|the|and|of|to|for|with|this|that|is|are|was|were|be|been|do|does|did|can|could|should|must|shall|in|on|an|a|during|audit|common|small|organisation|organization|documentation|required|evidence|creating|generating|explaining|suggested|questions|summary|notes|quiz|flashcards|new|chat|session)\b/g,
    ) || []
  ).length;
  return englishSignals >= 2;
}

const CANONICAL_LIBRARY_SESSION_LABELS: Record<
  string,
  Record<string, string>
> = {
  "Generating notes…": {
    es: "Generando notas…",
    fr: "Génération des notes…",
    it: "Generazione appunti…",
    ar: "جارٍ إنشاء الملاحظات…",
    hi: "नोट्स तैयार किए जा रहे हैं…",
  },
  "Creating summary…": {
    es: "Creando resumen…",
    fr: "Création du résumé…",
    it: "Creazione riepilogo…",
    ar: "جارٍ إنشاء الملخص…",
    hi: "सारांश तैयार किया जा रहा है…",
  },
  "Suggested questions": {
    es: "Preguntas sugeridas",
    fr: "Questions suggérées",
    it: "Domande suggerite",
    ar: "أسئلة مقترحة",
    hi: "सुझाए गए प्रश्न",
  },
  "Generating questions…": {
    es: "Generando preguntas…",
    fr: "Génération des questions…",
    it: "Generazione domande…",
    ar: "جارٍ إنشاء الأسئلة…",
    hi: "प्रश्न तैयार किए जा रहे हैं…",
  },
  "Generating quiz…": {
    es: "Generando cuestionario…",
    fr: "Génération du quiz…",
    it: "Generazione quiz…",
    ar: "جارٍ إنشاء الاختبار…",
    hi: "क्विज़ तैयार किया जा रहा है…",
  },
  "Explaining simply…": {
    es: "Explicando de forma sencilla…",
    fr: "Explication simple…",
    it: "Spiegazione semplice…",
    ar: "جارٍ الشرح ببساطة…",
    hi: "सरल शब्दों में समझाया जा रहा है…",
  },
  "Generating flashcards…": {
    es: "Generando tarjetas…",
    fr: "Génération des cartes…",
    it: "Generazione flashcard…",
    ar: "جارٍ إنشاء البطاقات…",
    hi: "फ़्लैशकार्ड तैयार किए जा रहे हैं…",
  },
  "New Chat": {
    es: "Nueva conversación",
    fr: "Nouvelle discussion",
    it: "Nuova chat",
    ar: "محادثة جديدة",
    hi: "नई चैट",
  },
  "New Session": {
    es: "Nueva sesión",
    fr: "Nouvelle session",
    it: "Nuova sessione",
    ar: "جلسة جديدة",
    hi: "नया सत्र",
  },
};

function matchCanonicalSessionLabel(title: string): string | null {
  const normalized = String(title || "")
    .trim()
    .replace(/\.\.\.$/, "…");
  if (CANONICAL_LIBRARY_SESSION_LABELS[normalized]) return normalized;
  return null;
}

/**
 * Localize chat session titles on read without mutating persisted DB records.
 * Canonical Studio labels resolve locally; stored English user/AI titles translate via batch cache.
 */
export async function localizeLibrarySessionTitles<
  T extends { id?: string; title?: string | null },
>(sessions: T[], locale: string): Promise<T[]> {
  const target = normalizeLocale(locale);
  if (!Array.isArray(sessions) || !sessions.length || target === "en") {
    return sessions;
  }

  const out = sessions.map((s) => ({ ...s }));
  const pending: Array<{ index: number; id?: string; text: string }> = [];

  for (let i = 0; i < out.length; i++) {
    const rawTitle = String(out[i]?.title || "").trim();
    if (!rawTitle) continue;

    const canonical = matchCanonicalSessionLabel(rawTitle);
    if (canonical) {
      const mapped = CANONICAL_LIBRARY_SESSION_LABELS[canonical]?.[target];
      if (mapped) out[i].title = mapped;
      continue;
    }

    if (looksLikeEnglishMarkdown(rawTitle) || looksLikeEnglishShortText(rawTitle)) {
      pending.push({ index: i, id: out[i]?.id, text: rawTitle });
    }
  }

  if (pending.length) {
    const translated = await translateBatch(
      pending.map((item) => ({
        text: item.text,
        targetLocale: target,
        sourceLocale: "en",
        contentType: "chat_session",
        contentId: item.id,
        field: "title",
      })),
    );
    pending.forEach((item, ti) => {
      const res = translated[ti];
      if (res?.translated && res.text?.trim()) {
        out[item.index].title = res.text;
      }
    });
  }

  return out;
}

/**
 * Translate Library Chat prose only. Never rewrites `sources` citation arrays.
 */
export async function applyLibraryChatLocaleFallback<
  T extends Record<string, any>,
>(payload: T, language: string): Promise<T> {
  const lang = resolveAiLanguage({ language });
  const locale = aiLanguageToAppLocale(lang);
  if (!lang || !locale || locale === "en") return payload;

  const next: Record<string, any> = { ...payload };
  const sourcesSnapshot = Array.isArray(next.sources) ? [...next.sources] : next.sources;

  if (typeof next.response === "string" && next.response.trim()) {
    const result = await maybeTranslateLibraryChatMarkdown(next.response, lang);
    if (result.translated) next.response = result.text;
  }

  if (Array.isArray(next.suggested_followups) && next.suggested_followups.length) {
    const followups = [...next.suggested_followups];
    const pending: Array<{ index: number; text: string }> = [];
    followups.forEach((q: unknown, i: number) => {
      if (typeof q !== "string" || !q.trim()) return;
      if (looksLikeEnglishMarkdown(q) || looksLikeEnglishShortText(q)) {
        pending.push({ index: i, text: q.slice(0, 500) });
      }
    });
    if (pending.length) {
      const translated = await translateBatch(
        pending.map((item) => ({
          text: item.text,
          targetLocale: locale,
          sourceLocale: "en",
          contentType: "ai_followup",
        })),
      );
      pending.forEach((item, ti) => {
        const res = translated[ti];
        if (res?.translated && res.text?.trim()) {
          followups[item.index] = res.text;
        }
      });
    }
    next.suggested_followups = followups;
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
