import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  appendBenchmarkLanguageToInstruction,
  applyBenchmarkLocaleFallback,
  buildBenchmarkChatLocaleInstruction,
  buildBenchmarkLocaleOutputInstructions,
  looksLikeEnglishMarkdown,
  maybeTranslateBenchmarkMarkdown,
  resolveBenchmarkAiLanguage,
} from "./benchmarkLocale";
import {
  applyRequestLocaleToBody,
  LOCALE_AI_LANGUAGE,
  SUPPORTED_LOCALES,
} from "../../../helpars/locales";

describe("Phase 3C-3 Benchmark generate-in-locale (six languages)", () => {
  for (const locale of SUPPORTED_LOCALES) {
    const language = LOCALE_AI_LANGUAGE[locale];

    it(`${locale}/${language}: locale instructions require narrative in ${language}`, () => {
      const block = buildBenchmarkLocaleOutputInstructions(language);
      assert.match(block, new RegExp(`BENCHMARK OUTPUT LANGUAGE:.*${language}`));
      assert.match(block, /benchmark summaries/i);
      assert.match(block, /gap analysis/i);
      assert.match(block, /recommendations/i);
      assert.match(block, /Do NOT translate or alter: overall_score/i);
      assert.match(block, /clause_number/i);
      assert.match(block, /Keep scoring, calculations, ranking/i);

      const folded = appendBenchmarkLanguageToInstruction(
        "Benchmark against latest library edition.",
        language,
      );
      assert.match(folded, /Benchmark against latest library edition/);
      assert.match(folded, new RegExp(`Write all user-facing Benchmark narrative fields in ${language}`));
    });

    it(`${locale}: request locale resolves to ${language}`, () => {
      const body = applyRequestLocaleToBody(
        { headers: { "x-locale": locale } },
        {},
      );
      assert.equal(resolveBenchmarkAiLanguage(body), language);
    });
  }

  it("missing locale defaults to English", () => {
    assert.equal(resolveBenchmarkAiLanguage({}), "English");
    assert.match(
      buildBenchmarkChatLocaleInstruction("English"),
      /Respond in English/,
    );
  });

  it("explicit body language wins over headers", () => {
    const body = applyRequestLocaleToBody(
      { headers: { "x-locale": "fr" } },
      { language: "Spanish" },
    );
    assert.equal(resolveBenchmarkAiLanguage(body), "Spanish");
  });
});

describe("Benchmark structured-data preservation", () => {
  it("does not rewrite scores, clause numbers, or enums during locale fallback", async () => {
    const input = {
      data: {
        overall_score: 72,
        grade: "B",
        compliance_percentage: 68,
        effectiveness_percentage: 61,
        standard_analyzed: "ISO 9001:2015",
        isoStandardId: "abc123",
        clause_compliance: [
          {
            clause_number: "7.5.1",
            clause_title:
              "L'organisation doit conserver les informations documentées pour cette exigence.",
            status: "partial",
            compliance_percentage: 55,
            evidence_found:
              "Les informations documentées et les exigences de mise en œuvre dans l'organisation.",
            gap_description:
              "L'organisation doit améliorer les informations documentées pour le fonctionnement.",
            recommendation:
              "Mettre en œuvre une procédure pour les informations documentées dans l'organisation.",
          },
        ],
        identified_gaps: [
          {
            priority: "high",
            clause_reference: "7.5.2",
            gap_title:
              "Informations documentées insuffisantes pour l'organisation",
            gap_description:
              "Les exigences de mise en œuvre ne sont pas couvertes dans l'organisation.",
            risk_level: "medium",
            iso_requirement: "ISO 9001:2015 7.5.2",
          },
        ],
        recommendations: [
          {
            priority: "high",
            clause_reference: "7.5",
            title: "Améliorer le contrôle des informations documentées",
            description:
              "L'organisation doit définir une procédure pour les informations documentées.",
            benefit_statement:
              "Meilleure conformité aux exigences de mise en œuvre.",
            effort_level: "medium",
            estimated_timeline: "30 jours",
          },
        ],
        strengths: [
          "L'organisation dispose d'informations documentées pour les processus clés.",
        ],
        opportunities_for_improvement: [
          "Renforcer les exigences de mise en œuvre dans l'organisation.",
        ],
        common_nonconformities: [
          "Informations documentées incomplètes pour les exigences.",
        ],
      },
    };

    const out = await applyBenchmarkLocaleFallback(input, "French");
    assert.equal(out.data.overall_score, 72);
    assert.equal(out.data.grade, "B");
    assert.equal(out.data.compliance_percentage, 68);
    assert.equal(out.data.effectiveness_percentage, 61);
    assert.equal(out.data.isoStandardId, "abc123");
    assert.equal(out.data.standard_analyzed, "ISO 9001:2015");
    assert.equal(out.data.clause_compliance[0].clause_number, "7.5.1");
    assert.equal(out.data.clause_compliance[0].status, "partial");
    assert.equal(out.data.clause_compliance[0].compliance_percentage, 55);
    assert.equal(out.data.identified_gaps[0].priority, "high");
    assert.equal(out.data.identified_gaps[0].risk_level, "medium");
    assert.equal(out.data.identified_gaps[0].clause_reference, "7.5.2");
    assert.equal(out.data.recommendations[0].effort_level, "medium");
    // Already-localized French prose is not double-translated
    assert.match(out.data.clause_compliance[0].evidence_found, /informations documentées/);
  });

  it("scores remain identical across language fallback targets for same English-looking input when MT is skipped for English", async () => {
    const base = {
      data: {
        overall_score: 81,
        compliance_percentage: 77,
        clause_compliance: [
          {
            clause_number: "4.1",
            status: "conform",
            compliance_percentage: 90,
            clause_title: "Context of the organization",
            evidence_found: "Documented context analysis present",
            gap_description: "",
            recommendation: "Maintain current practice",
          },
        ],
      },
    };
    for (const language of ["English", "French", "Spanish"]) {
      const out = await applyBenchmarkLocaleFallback(
        structuredClone(base),
        language,
      );
      assert.equal(out.data.overall_score, 81);
      assert.equal(out.data.compliance_percentage, 77);
      assert.equal(out.data.clause_compliance[0].clause_number, "4.1");
      assert.equal(out.data.clause_compliance[0].compliance_percentage, 90);
      assert.equal(out.data.clause_compliance[0].status, "conform");
    }
  });
});

describe("Benchmark MT safety (no double translation)", () => {
  it("detects English prose for MT fallback", () => {
    const english = `
The organization shall maintain documented information and the implementation
guidance must include recommendations for this requirement and clause compliance.
`;
    assert.equal(looksLikeEnglishMarkdown(english), true);
  });

  it("does not treat French prose as English", () => {
    const french =
      "L'organisation doit conserver les informations documentées pour soutenir le fonctionnement des processus et les exigences de mise en œuvre.";
    assert.equal(looksLikeEnglishMarkdown(french), false);
  });

  it("skips MT when content is already localized", async () => {
    const french =
      "L'organisation doit conserver les informations documentées pour soutenir le fonctionnement des processus et les exigences de mise en œuvre.";
    const result = await maybeTranslateBenchmarkMarkdown(french, "French");
    assert.equal(result.translated, false);
    assert.equal(result.text, french);
  });
});

describe("Benchmark chat locale instruction", () => {
  it("preserves scores and clause references in non-English chat cue", () => {
    const instr = buildBenchmarkChatLocaleInstruction("Italian");
    assert.match(instr, /Italian/);
    assert.match(instr, /scores|percentages/i);
    assert.match(instr, /clause numbers/i);
  });
});
