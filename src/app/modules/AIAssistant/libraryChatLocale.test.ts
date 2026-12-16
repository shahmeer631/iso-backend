import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyLibraryChatLocaleFallback,
  buildLibraryChatLocaleInstruction,
  buildLibraryChatLocaleOutputInstructions,
  localizeLibrarySessionTitles,
  looksLikeEnglishMarkdown,
  looksLikeEnglishShortText,
  maybeTranslateLibraryChatMarkdown,
  resolveLibraryChatAiLanguage,
} from "./libraryChatLocale";
import {
  applyRequestLocaleToBody,
  LOCALE_AI_LANGUAGE,
  SUPPORTED_LOCALES,
} from "../../../helpars/locales";

describe("Phase 3C-4 Library Chat generate-in-locale (six languages)", () => {
  for (const locale of SUPPORTED_LOCALES) {
    const language = LOCALE_AI_LANGUAGE[locale];

    it(`${locale}/${language}: Library instructions require narrative in ${language}`, () => {
      const block = buildLibraryChatLocaleOutputInstructions(language);
      assert.match(
        block,
        new RegExp(`LIBRARY CHAT OUTPUT LANGUAGE:.*${language}`),
      );
      assert.match(block, /quoting original ISO/i);
      assert.match(block, /document titles|source names|document IDs/i);
      assert.match(block, /Never fabricate translated quotations/i);
      assert.match(block, /page\/clause references/i);
    });

    it(`${locale}: request locale resolves to ${language}`, () => {
      const body = applyRequestLocaleToBody(
        { headers: { "x-locale": locale } },
        {},
      );
      assert.equal(resolveLibraryChatAiLanguage(body), language);
    });
  }

  it("reads language from nested context when top-level missing", () => {
    assert.equal(
      resolveLibraryChatAiLanguage({
        context: { language: "Italian", purpose: "library_standards" },
      }),
      "Italian",
    );
  });

  it("missing locale defaults to English", () => {
    assert.equal(resolveLibraryChatAiLanguage({}), "English");
    assert.match(
      buildLibraryChatLocaleInstruction("English"),
      /Respond in English/,
    );
  });
});

describe("Library Chat citation preservation", () => {
  it("never rewrites sources array during locale fallback", async () => {
    const sources = [
      "ISO/IEC 27001:2022",
      "ISO/IEC 27001:2022 — pages 4, 12",
      "A.5.1",
    ];
    const out = await applyLibraryChatLocaleFallback(
      {
        response:
          "Selon les informations documentées, l'organisation doit appliquer les exigences de mise en œuvre pour cette clause.",
        sources,
        suggested_followups: [
          "Quelles preuves l'organisation doit-elle conserver pour les informations documentées ?",
        ],
      },
      "French",
    );
    assert.deepEqual(out.sources, sources);
    assert.match(out.response, /informations documentées/);
  });

  it("skips MT for already-localized Library answers", async () => {
    const french =
      "L'organisation doit conserver les informations documentées pour soutenir le fonctionnement des processus et les exigences de mise en œuvre.";
    const result = await maybeTranslateLibraryChatMarkdown(french, "French");
    assert.equal(result.translated, false);
    assert.equal(result.text, french);
  });

  it("detects English Library prose for MT safety net", () => {
    const english =
      "Review the documented information requirements and verify implementation guidance for this clause with clear evidence.";
    assert.equal(looksLikeEnglishMarkdown(english), true);
  });
});

describe("Library Chat mixed-language quotation guidance", () => {
  it("instructs keeping original quotations while explaining in selected language", () => {
    const block = buildLibraryChatLocaleOutputInstructions("Arabic");
    assert.match(block, /Keep the quotation in its original language/i);
    assert.match(block, /explain its meaning in the selected language/i);
    assert.match(
      buildLibraryChatLocaleInstruction("Spanish"),
      /original source quotations/i,
    );
  });
});

describe("Library Chat short question & history session localization", () => {
  it("detects short English questions and titles while skipping localized ones", () => {
    assert.equal(looksLikeEnglishShortText("What documentation is required?"), true);
    assert.equal(
      looksLikeEnglishShortText("What are the common non-conformances in this area?"),
      true,
    );
    assert.equal(looksLikeEnglishShortText("During an audit of a..."), true);

    assert.equal(
      looksLikeEnglishShortText("¿Qué documentación es necesaria para esta norma?"),
      false,
    );
    assert.equal(
      looksLikeEnglishShortText("Quelles sont les exigences documentaires principales ?"),
      false,
    );
    assert.equal(
      looksLikeEnglishShortText("ما هي المتطلبات الأساسية لهذه المواصفة؟"),
      false,
    );
    assert.equal(
      looksLikeEnglishShortText("इस मानक के मुख्य दस्तावेज़ीकरण आवश्यकताएँ क्या हैं?"),
      false,
    );
  });

  it("localizes canonical Library Studio session titles across all non-English locales without mutating originals", async () => {
    const input = [
      { id: "s1", title: "Creating summary…" },
      { id: "s2", title: "Explaining simply…" },
      { id: "s3", title: "Suggested questions" },
    ];
    for (const locale of ["fr", "es", "it", "ar", "hi"] as const) {
      const out = await localizeLibrarySessionTitles(input, locale);
      assert.equal(out.length, 3);
      out.forEach((row, i) => {
        assert.notEqual(row.title, input[i].title);
        assert.ok(row.title && row.title.trim().length > 0);
      });
    }
    // English & original array remain intact
    const enOut = await localizeLibrarySessionTitles(input, "en");
    assert.equal(enOut[0].title, "Creating summary…");
    assert.equal(input[0].title, "Creating summary…");
  });
});
