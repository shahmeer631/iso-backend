import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyAssistantLocaleFallback,
  buildAssistantChatLocaleInstruction,
  buildAssistantLocaleOutputInstructions,
  looksLikeEnglishMarkdown,
  maybeTranslateAssistantMarkdown,
  resolveAssistantAiLanguage,
} from "./assistantLocale";
import {
  applyRequestLocaleToBody,
  LOCALE_AI_LANGUAGE,
  SUPPORTED_LOCALES,
} from "../../../helpars/locales";

describe("Phase 3C-4 Universal Ask generate-in-locale (six languages)", () => {
  for (const locale of SUPPORTED_LOCALES) {
    const language = LOCALE_AI_LANGUAGE[locale];

    it(`${locale}/${language}: Ask AI instructions require narrative in ${language}`, () => {
      const block = buildAssistantLocaleOutputInstructions(language);
      assert.match(block, new RegExp(`ASK AI OUTPUT LANGUAGE:.*${language}`));
      assert.match(block, /follow-ups|explanations|summaries/i);
      assert.match(block, /quoting source material/i);
      assert.match(block, /Do not fabricate translated quotations/i);
      assert.match(block, /Preserve ISO standard names/i);
    });

    it(`${locale}: request locale resolves to ${language}`, () => {
      const body = applyRequestLocaleToBody(
        { headers: { "x-locale": locale } },
        {},
      );
      assert.equal(resolveAssistantAiLanguage(body), language);
    });
  }

  it("missing locale defaults to English", () => {
    assert.equal(resolveAssistantAiLanguage({}), "English");
    assert.match(
      buildAssistantChatLocaleInstruction("English"),
      /Respond in English/,
    );
  });

  it("explicit body language wins over headers", () => {
    const body = applyRequestLocaleToBody(
      { headers: { "x-locale": "fr" } },
      { language: "Arabic" },
    );
    assert.equal(resolveAssistantAiLanguage(body), "Arabic");
  });
});

describe("Ask AI citation / quotation preservation", () => {
  it("does not rewrite sources during locale fallback", async () => {
    const out = await applyAssistantLocaleFallback(
      {
        response:
          "L'organisation doit appliquer les informations documentées selon les exigences de mise en œuvre dans cette organisation.",
        sources: ["ISO 9001:2015", "ISO/IEC 27001:2022 — page 12"],
        suggested_followups: [
          "Quelles sont les exigences pour les informations documentées dans l'organisation ?",
        ],
      },
      "French",
    );
    assert.deepEqual(out.sources, [
      "ISO 9001:2015",
      "ISO/IEC 27001:2022 — page 12",
    ]);
    assert.match(out.response, /informations documentées/);
  });

  it("skips MT when answer is already localized", async () => {
    const french =
      "L'organisation doit conserver les informations documentées pour soutenir le fonctionnement des processus et les exigences de mise en œuvre.";
    const result = await maybeTranslateAssistantMarkdown(french, "French");
    assert.equal(result.translated, false);
  });

  it("detects English for MT fallback", () => {
    const english =
      "The organization shall maintain documented information and the implementation guidance must include clause references for this requirement.";
    assert.equal(looksLikeEnglishMarkdown(english), true);
  });
});
