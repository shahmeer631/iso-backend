import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyRequestLocaleToBody,
  bodyHasExplicitLocale,
  DEFAULT_LOCALE,
  localeToAiLanguage,
  parseAcceptLanguageHeader,
  parseSupportedLocale,
  resolveAiLanguage,
  resolveContentRequestLocale,
  resolveRequestLocale,
  SUPPORTED_LOCALES,
} from "./locales";

describe("resolveRequestLocale", () => {
  it("reads supported X-Locale values", () => {
    for (const locale of SUPPORTED_LOCALES) {
      assert.equal(
        resolveRequestLocale({ headers: { "x-locale": locale } }),
        locale,
      );
    }
  });

  it("normalizes regional X-Locale variants", () => {
    assert.equal(
      resolveRequestLocale({ headers: { "X-Locale": "fr-FR" } }),
      "fr",
    );
    assert.equal(
      resolveRequestLocale({ headers: { "x-locale": "es_MX" } }),
      "es",
    );
    assert.equal(
      resolveRequestLocale({ headers: { "x-locale": "HI-IN" } }),
      "hi",
    );
  });

  it("falls back to Accept-Language regional tags", () => {
    assert.equal(
      resolveRequestLocale({
        headers: { "accept-language": "fr-FR,fr;q=0.9,en;q=0.8" },
      }),
      "fr",
    );
    assert.equal(
      resolveRequestLocale({
        headers: { "Accept-Language": "de-DE,de;q=0.9,it-IT;q=0.8" },
      }),
      "it",
    );
  });

  it("defaults to en when locale headers are missing", () => {
    assert.equal(resolveRequestLocale({ headers: {} }), DEFAULT_LOCALE);
    assert.equal(resolveRequestLocale({}), DEFAULT_LOCALE);
  });

  it("falls back to en for unsupported locale values", () => {
    assert.equal(
      resolveRequestLocale({ headers: { "x-locale": "de" } }),
      "en",
    );
    assert.equal(
      resolveRequestLocale({ headers: { "x-locale": "zh-CN" } }),
      "en",
    );
    assert.equal(
      resolveRequestLocale({
        headers: { "accept-language": "de-DE,ja;q=0.8" },
      }),
      "en",
    );
    assert.equal(parseSupportedLocale("pt-BR"), null);
    assert.equal(parseAcceptLanguageHeader("de,ja"), null);
  });

  it("prefers X-Locale over Accept-Language", () => {
    assert.equal(
      resolveRequestLocale({
        headers: {
          "x-locale": "ar",
          "accept-language": "fr-FR,fr;q=0.9",
        },
      }),
      "ar",
    );
  });
});

describe("applyRequestLocaleToBody / body language compatibility", () => {
  it("does not overwrite explicit body language", () => {
    const body = applyRequestLocaleToBody(
      { headers: { "x-locale": "fr" } },
      { language: "German", topic: "x" },
    );
    assert.equal(body.language, "German");
    assert.equal(body.topic, "x");
    assert.equal(bodyHasExplicitLocale({ language: "German" }), true);
  });

  it("does not overwrite explicit body locale", () => {
    const body = applyRequestLocaleToBody(
      { headers: { "x-locale": "fr" } },
      { locale: "hi" },
    );
    assert.equal(body.locale, "hi");
    assert.equal(body.language, undefined);
  });

  it("injects locale + AI language from headers when body has none", () => {
    const body = applyRequestLocaleToBody(
      { headers: { "x-locale": "es" } },
      { text: "hello" },
    );
    assert.equal(body.locale, "es");
    assert.equal(body.language, "Spanish");
    assert.equal(body.text, "hello");
  });

  it("defaults injected language to English without headers", () => {
    const body = applyRequestLocaleToBody({}, {});
    assert.equal(body.locale, "en");
    assert.equal(body.language, "English");
  });

  it("keeps resolveAiLanguage body precedence after merge", () => {
    const withBodyLanguage = applyRequestLocaleToBody(
      { headers: { "x-locale": "fr" } },
      { language: "Italian" },
    );
    assert.equal(resolveAiLanguage(withBodyLanguage), "Italian");

    const fromHeaders = applyRequestLocaleToBody(
      { headers: { "x-locale": "ar" } },
      {},
    );
    assert.equal(resolveAiLanguage(fromHeaders), "Arabic");
  });
});

describe("localeToAiLanguage", () => {
  it("maps app locales to AI language names", () => {
    assert.equal(localeToAiLanguage("en"), "English");
    assert.equal(localeToAiLanguage("fr-FR"), "French");
    assert.equal(localeToAiLanguage("ar"), "Arabic");
  });
});

describe("resolveContentRequestLocale", () => {
  it("prefers query locale over headers", () => {
    assert.equal(
      resolveContentRequestLocale({
        query: { locale: "it" },
        headers: { "x-locale": "fr" },
      }),
      "it",
    );
  });

  it("accepts query lang alias", () => {
    assert.equal(
      resolveContentRequestLocale({ query: { lang: "hi" } }),
      "hi",
    );
  });

  it("ignores invalid query and falls back to headers / en", () => {
    assert.equal(
      resolveContentRequestLocale({
        query: { locale: "de" },
        headers: { "x-locale": "es" },
      }),
      "es",
    );
    assert.equal(
      resolveContentRequestLocale({ query: { locale: "zh" } }),
      "en",
    );
  });
});
