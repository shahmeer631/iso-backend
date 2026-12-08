/**
 * Audit Lens locale helpers (Phase 3C-2).
 * Generate-in-locale first; Google Translate only as an English-fallback safety net.
 * Reuses English-detection helpers from Phase 3C-1 without modifying Navigator behaviour.
 */

import { buildLocaleOutputInstructions, resolveAiLanguage } from "../../../helpars/locales";
import { translateText } from "../../../helpars/translationService";
import {
  aiLanguageToAppLocale,
  looksLikeEnglishMarkdown,
} from "./navigatorLocale";

/**
 * Stronger Audit Lens generate-in-locale block.
 * Covers all user-facing audit narrative while preserving ISO identifiers / schema.
 */
export function buildAuditLensLocaleOutputInstructions(language: string): string {
  const lang = String(language || "English").trim() || "English";
  const shared = buildLocaleOutputInstructions(lang);
  return [
    shared,
    `AUDIT LENS OUTPUT LANGUAGE: Produce all user-facing Audit Lens narrative in ${lang}.`,
    "This includes: audit observations guidance, findings/nonconformity phrasing guidance, evidence descriptions, recommendations, corrective action guidance, executive summaries, risk explanations, improvement opportunities, auditor questions/checkpoints, work-paper field labels that are prose (placeholders may stay in English), and demonstrated case study narrative.",
    "Keep exact H2/H3 heading schema in English as required by the API contract (## Audit Step, ## 1. Auditor Guidance, ## 2. Audit Paper / Document, ## 3. Documented Information Template, ## 4. Demonstrated Case Study, and mandated ### subheadings such as What to Do / When to Do It / Why It Is Necessary).",
    "Do not invent audit evidence, findings, NCs, OFIs, or compliance decisions.",
    "Do not change finding severity or classification codes. Do not turn recommendations into mandatory requirements.",
    "Do not invent translated ISO requirements. Preserve shall/should/may meaning. Keep mandatory vs recommended distinctions clear.",
    "Preserve ISO standard names/numbers, clause identifiers, finding IDs, severity codes, URLs, evidence identifiers, and source references in their original form.",
    "Do not translate JSON keys, machine-readable statuses/enumerations, or structured identifiers.",
  ].join("\n");
}

export async function maybeTranslateAuditMarkdown(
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

const AUDIT_PROSE_FIELDS = [
  "guidance",
  "template_preview",
  "auditor_guidance",
  "audit_paper",
  "documented_information_template",
  "case_study",
  "what_to_do",
  "when_to_do_it",
  "why_it_is_necessary",
  "specification_to_check",
  "evidence_to_look_for",
  "audit_questions",
  "description",
] as const;

/**
 * Apply English→locale MT fallback only to Audit prose fields that still look English.
 * Does not rewrite step numbers, titles used as IDs, or machine-readable enums.
 */
export async function applyAuditLensLocaleFallback<T extends Record<string, any>>(
  doc: T,
  language: string,
): Promise<T> {
  const lang = resolveAiLanguage({ language });
  if (!lang || aiLanguageToAppLocale(lang) === "en") return doc;

  const next: Record<string, any> = { ...doc };
  for (const field of AUDIT_PROSE_FIELDS) {
    const value = next[field];
    if (typeof value !== "string" || !value.trim()) continue;
    const result = await maybeTranslateAuditMarkdown(value, lang);
    if (result.translated) next[field] = result.text;
  }

  // Context options: localize description prose only
  if (Array.isArray(next.options)) {
    next.options = await Promise.all(
      next.options.map(async (opt: any) => {
        if (!opt || typeof opt !== "object") return opt;
        const description = opt.description;
        if (typeof description !== "string" || !description.trim()) return opt;
        const result = await maybeTranslateAuditMarkdown(description, lang);
        return result.translated ? { ...opt, description: result.text } : opt;
      }),
    );
  }

  return next as T;
}

export function resolveAuditLensAiLanguage(payload: {
  language?: unknown;
  locale?: unknown;
  preferredLanguage?: unknown;
}): string {
  return resolveAiLanguage(payload);
}

export function buildAuditLensChatLocaleInstruction(language: string): string {
  const lang = String(language || "English").trim() || "English";
  if (lang.toLowerCase() === "english" || lang.toLowerCase() === "en") {
    return "LANGUAGE: Respond in English.";
  }
  return [
    `LANGUAGE: Write all user-facing Audit Lens answer prose in ${lang}.`,
    "Preserve ISO standard identifiers, clause numbers, finding IDs, severity codes, URLs, and source references.",
    "Do not invent evidence or change finding classifications. Do not turn recommendations into mandatory requirements.",
  ].join(" ");
}

export { aiLanguageToAppLocale, looksLikeEnglishMarkdown };
