import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildGenerationInstructions, foldInstructionsIntoPayload } from "./navigatorGenerate.prompt";
import {
  aiLanguageToAppLocale,
  applyNavigatorLocaleFallback,
  buildNavigatorLocaleOutputInstructions,
  looksLikeEnglishMarkdown,
  maybeTranslateNavigatorMarkdown,
  resolveNavigatorAiLanguage,
} from "./navigatorLocale";
import { applyRequestLocaleToBody, LOCALE_AI_LANGUAGE, SUPPORTED_LOCALES } from "../../../helpars/locales";

const SAMPLE_ORG =
  "Acme Manufacturing produces automotive components in Lyon and employs 220 staff.";

function buildPromptForLanguage(language: string): string {
  return [
    buildGenerationInstructions({
      orgContext: SAMPLE_ORG,
      isoStandard: "ISO 9001:2015",
      clause: "7.5",
      documentTitle: "Documented Information Control Procedure",
      outputType: "Procedure",
      tone: "professional",
      language,
      groundingExcerpt:
        "ISO STANDARD (ISO 9001:2015): The organization shall maintain documented information...",
    }),
    buildNavigatorLocaleOutputInstructions(language),
  ].join("\n\n");
}

describe("Phase 3C-1 Navigator generate-in-locale (six languages)", () => {
  for (const locale of SUPPORTED_LOCALES) {
    const language = LOCALE_AI_LANGUAGE[locale];

    it(`${locale}/${language}: prompt requires user-facing content in ${language}`, () => {
      const prompt = buildPromptForLanguage(language);
      assert.match(prompt, new RegExp(`Write ALL user-facing prose in ${language}`));
      assert.match(prompt, new RegExp(`NAVIGATOR OUTPUT LANGUAGE:.*${language}`));
      assert.match(prompt, /Preserve ISO standard identifiers, clause numbers/i);
      assert.match(prompt, /## 1\. Documented Information Template/);
      assert.match(prompt, /## 2\. Implementation Guidance Package/);
      assert.match(prompt, /## 3\. Daily Usability & Operational Tools/);
      assert.match(prompt, /Do not invent translated ISO requirements/i);
      assert.match(prompt, /mandatory vs recommended/i);
      // Schema headings stay English
      assert.match(prompt, /Purpose & Strategic Intent/);
    });

    it(`${locale}/${language}: folded payload carries LANGUAGE cue`, () => {
      const folded = foldInstructionsIntoPayload({
        organization_context: SAMPLE_ORG,
        specific_requirements: "ISO 9001:2015",
        output_type: "Procedure",
        documentTitle: "Documented Information Control Procedure",
        clause: "7.5",
        language,
      });
      assert.match(folded.specific_requirements, new RegExp(`LANGUAGE:.*${language}`));
      assert.match(folded.specific_requirements, /ISO 9001:2015/);
      assert.match(folded.specific_requirements, /Clause: 7\.5/);
    });

    it(`${locale}: request locale resolves to ${language}`, () => {
      const body = applyRequestLocaleToBody(
        { headers: { "x-locale": locale } },
        {},
      );
      assert.equal(resolveNavigatorAiLanguage(body), language);
      assert.equal(aiLanguageToAppLocale(language), locale);
    });
  }

  it("missing locale defaults to English", () => {
    assert.equal(resolveNavigatorAiLanguage({}), "English");
    assert.equal(aiLanguageToAppLocale("English"), "en");
  });

  it("explicit body language wins over headers", () => {
    const body = applyRequestLocaleToBody(
      { headers: { "x-locale": "fr" } },
      { language: "Italian" },
    );
    assert.equal(resolveNavigatorAiLanguage(body), "Italian");
  });
});

describe("Navigator MT safety (no double translation)", () => {
  it("detects English prose for MT fallback", () => {
    const english = `
## 1. Documented Information Template
The organization shall maintain documented information to support the operation
of its processes and retain documented information as evidence of implementation.
Implementation guidance must include a step-by-step rollout checklist for this requirement.
`;
    assert.equal(looksLikeEnglishMarkdown(english), true);
  });

  it("does not treat French prose as English", () => {
    const french = `
## 1. Documented Information Template
L'organisation doit conserver les informations documentées pour soutenir le fonctionnement
des processus et conserver les preuves. Les exigences de mise en œuvre doivent inclure
une liste de contrôle pour cette procédure dans l'organisation.
`;
    assert.equal(looksLikeEnglishMarkdown(french), false);
  });

  it("does not treat Spanish prose as English", () => {
    const spanish = `
La organización debe mantener la información documentada para apoyar la operación
de los procesos y conservar evidencias. Los requisitos de implementación para esta
organización deben incluir una lista de verificación clara.
`;
    assert.equal(looksLikeEnglishMarkdown(spanish), false);
  });

  it("does not treat Arabic prose as English", () => {
    const arabic =
      "يجب على المنظمة الاحتفاظ بالمعلومات الموثقة لدعم تشغيل عملياتها والاحتفاظ بالأدلة على التنفيذ وفقاً للمتطلبات.";
    assert.equal(looksLikeEnglishMarkdown(arabic), false);
  });

  it("skips MT when content is already localized French", async () => {
    const french =
      "L'organisation doit conserver les informations documentées pour soutenir le fonctionnement des processus et les exigences de mise en œuvre dans cette organisation.";
    const result = await maybeTranslateNavigatorMarkdown(french, "French");
    assert.equal(result.translated, false);
    assert.equal(result.text, french);
  });

  it("skips MT for English target language", async () => {
    const english =
      "The organization shall maintain documented information for the operation of processes and retain evidence of implementation guidance.";
    const result = await maybeTranslateNavigatorMarkdown(english, "English");
    assert.equal(result.translated, false);
  });

  it("does not rewrite metadata identifiers in locale fallback", async () => {
    const doc = await applyNavigatorLocaleFallback(
      {
        content:
          "L'organisation doit conserver les informations documentées pour soutenir le fonctionnement des processus et les exigences de mise en œuvre.",
        metadata: {
          language: "French",
          iso_standard: "ISO 9001:2015",
          clause: "7.5",
        },
        iso_clauses_referenced: ["7.5.1", "7.5.2"],
      },
      "French",
    );
    assert.equal(doc.metadata.iso_standard, "ISO 9001:2015");
    assert.equal(doc.metadata.clause, "7.5");
    assert.deepEqual(doc.iso_clauses_referenced, ["7.5.1", "7.5.2"]);
    // French content left alone (no double MT)
    assert.match(doc.content, /informations documentées/);
  });
});

describe("Technical accuracy cues in Navigator locale instructions", () => {
  it("requires preserving clause identifiers and mandatory/recommended distinction", () => {
    const block = buildNavigatorLocaleOutputInstructions("Arabic");
    assert.match(block, /clause/i);
    assert.match(block, /mandatory vs recommended/i);
    assert.match(block, /Do not invent translated ISO requirements/i);
    assert.match(block, /JSON keys/i);
    assert.match(block, /H2\/H3 heading schema in English/i);
  });
});
