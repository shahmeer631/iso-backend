import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildAuditStepInstructions,
  foldAuditInstructionsIntoPayload,
} from "./auditLens.prompt";
import {
  applyAuditLensLocaleFallback,
  buildAuditLensChatLocaleInstruction,
  buildAuditLensLocaleOutputInstructions,
  looksLikeEnglishMarkdown,
  maybeTranslateAuditMarkdown,
  resolveAuditLensAiLanguage,
} from "./auditLensLocale";
import {
  applyRequestLocaleToBody,
  LOCALE_AI_LANGUAGE,
  SUPPORTED_LOCALES,
} from "../../../helpars/locales";

const LOCKED = {
  organization: "Acme Manufacturing",
  criteria: "ISO 9001:2015",
  scope: "Production and Quality",
  objective: "Assess conformity of documented information controls",
  clause: "7.5",
};

function buildStepPrompt(language: string): string {
  return buildAuditStepInstructions({
    stepNumber: 2,
    stepTitle: "Document Review",
    stage: "Plan",
    lockedContext: LOCKED,
    groundingExcerpt:
      "ISO STANDARD (ISO 9001:2015): The organization shall maintain documented information...",
    language,
  });
}

describe("Phase 3C-2 Audit Lens generate-in-locale (six languages)", () => {
  for (const locale of SUPPORTED_LOCALES) {
    const language = LOCALE_AI_LANGUAGE[locale];

    it(`${locale}/${language}: step prompt requires narrative in ${language}`, () => {
      const prompt = buildStepPrompt(language);
      assert.match(prompt, new RegExp(`AUDIT LENS OUTPUT LANGUAGE:.*${language}`));
      assert.match(
        prompt,
        new RegExp(`Write all user-facing guidance prose in ${language}`),
      );
      assert.match(prompt, /## 1\. Auditor Guidance/);
      assert.match(prompt, /## 2\. Audit Paper \/ Document/);
      assert.match(prompt, /## 3\. Documented Information Template/);
      assert.match(prompt, /## 4\. Demonstrated Case Study/);
      assert.match(prompt, /Do not invent audit evidence/i);
      assert.match(prompt, /finding severity or classification/i);
      assert.match(prompt, /Preserve ISO standard names/i);
      assert.match(prompt, /clause identifiers/i);
    });

    it(`${locale}/${language}: folded locked_context carries LANGUAGE cue`, () => {
      const folded = foldAuditInstructionsIntoPayload({
        lockedContext: LOCKED,
        stepNumber: 2,
        stepTitle: "Document Review",
        stage: "Plan",
        instructions: buildStepPrompt(language),
        language,
      });
      assert.equal(folded.language, language);
      assert.match(
        String(folded.locked_context.auditor_output_directive),
        new RegExp(`LANGUAGE:.*${language}`),
      );
      assert.equal(
        (folded.locked_context as any)._audit_lens_brief.language,
        language,
      );
      // Machine-readable structure unchanged
      assert.equal(folded.step_number, 2);
      assert.equal(folded.step_title, "Document Review");
      assert.equal(folded.stage, "Plan");
    });

    it(`${locale}: request locale resolves to ${language}`, () => {
      const body = applyRequestLocaleToBody(
        { headers: { "x-locale": locale } },
        {},
      );
      assert.equal(resolveAuditLensAiLanguage(body), language);
    });
  }

  it("missing locale defaults to English", () => {
    assert.equal(resolveAuditLensAiLanguage({}), "English");
    assert.match(
      buildAuditLensChatLocaleInstruction("English"),
      /Respond in English/,
    );
  });

  it("explicit body language wins over headers", () => {
    const body = applyRequestLocaleToBody(
      { headers: { "x-locale": "fr" } },
      { language: "Hindi" },
    );
    assert.equal(resolveAuditLensAiLanguage(body), "Hindi");
  });
});

describe("Audit Lens MT safety (no double translation)", () => {
  it("detects English audit guidance for MT fallback", () => {
    const english = `
## 1. Auditor Guidance
### What to Do
Review the documented information control procedure and verify whether records
are retained as evidence of implementation for this requirement and clause.
`;
    assert.equal(looksLikeEnglishMarkdown(english), true);
  });

  it("does not treat French audit prose as English", () => {
    const french = `
## 1. Auditor Guidance
Vérifier les informations documentées et les exigences de mise en œuvre dans
l'organisation. L'auditeur doit confirmer les preuves pour cette procédure.
`;
    assert.equal(looksLikeEnglishMarkdown(french), false);
  });

  it("skips MT when case study is already localized", async () => {
    const french =
      "L'organisation doit conserver les informations documentées pour soutenir le fonctionnement des processus et les exigences de mise en œuvre.";
    const result = await maybeTranslateAuditMarkdown(french, "French");
    assert.equal(result.translated, false);
    assert.equal(result.text, french);
  });

  it("does not rewrite identifiers during locale fallback", async () => {
    const doc = await applyAuditLensLocaleFallback(
      {
        guidance:
          "L'organisation doit conserver les informations documentées pour soutenir le fonctionnement des processus et les exigences.",
        step_number: 2,
        title: "Document Review",
        stage: "Plan",
        case_study:
          "L'auditeur doit vérifier les informations documentées dans l'organisation pour cette exigence.",
      },
      "French",
    );
    assert.equal(doc.step_number, 2);
    assert.equal(doc.title, "Document Review");
    assert.equal(doc.stage, "Plan");
    assert.match(doc.guidance, /informations documentées/);
  });

  it("localizes option descriptions only when still English-looking", async () => {
    const out = await applyAuditLensLocaleFallback(
      {
        options: [
          {
            criteria: "ISO 9001:2015",
            description:
              "L'organisation et les exigences pour l'information documentée dans cette procédure de mise en œuvre.",
          },
        ],
      },
      "French",
    );
    assert.equal(out.options[0].criteria, "ISO 9001:2015");
    assert.match(out.options[0].description, /information documentée|exigences/);
  });
});

describe("Audit Lens technical accuracy cues", () => {
  it("requires preserving severity and forbidding invented evidence", () => {
    const block = buildAuditLensLocaleOutputInstructions("Arabic");
    assert.match(block, /Do not invent audit evidence/i);
    assert.match(block, /finding severity or classification/i);
    assert.match(block, /recommendations into mandatory requirements/i);
    assert.match(block, /JSON keys/i);
    assert.match(block, /H2\/H3 heading schema in English/i);
  });

  it("chat locale instruction preserves clause/finding identifiers", () => {
    const instr = buildAuditLensChatLocaleInstruction("Spanish");
    assert.match(instr, /Spanish/);
    assert.match(instr, /clause numbers/i);
    assert.match(instr, /finding IDs/i);
    assert.match(instr, /severity codes/i);
  });
});
