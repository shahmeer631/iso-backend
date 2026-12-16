import assert from "node:assert/strict";
import test from "node:test";
import {
  LIBRARY_STUDIO_QUESTION_COUNT,
  LIBRARY_STARTER_QUESTION_COUNT,
  buildLibraryTaskInstructions,
  countLibraryQuizQuestions,
  extractLibraryQuizQuestionTexts,
  libraryQuestionFingerprint,
  parseGeneratedExamQuestions,
  parseGeneratedStarterQuestions,
} from "./libraryStandards.grounding";

test("LIBRARY_STUDIO_QUESTION_COUNT defaults to 20", () => {
  assert.equal(LIBRARY_STUDIO_QUESTION_COUNT, 20);
  assert.equal(LIBRARY_STARTER_QUESTION_COUNT, 5);
});

test("buildLibraryTaskInstructions exam requests 20 by default", () => {
  const text = buildLibraryTaskInstructions(
    "exam_questions",
    "ISO/IEC 27001:2022",
  );
  assert.match(text, /Generate 20 EXTREMELY DIFFICULT/i);
  assert.match(text, /Q20/);
  assert.doesNotMatch(text, /Generate 5 EXTREMELY DIFFICULT/i);
});

test("buildLibraryTaskInstructions quiz requests 20 by default", () => {
  const text = buildLibraryTaskInstructions("quiz", "ISO 9001:2015");
  assert.match(text, /exactly 20 multiple-choice/);
  assert.match(text, /Questions 2–20/);
  assert.doesNotMatch(text, /Questions 2–5/);
});

test("buildLibraryTaskInstructions starter chips stay at 5 open-ended", () => {
  const text = buildLibraryTaskInstructions(
    "starter_questions",
    "ISO 9001:2015",
  );
  assert.match(text, /exactly 5 short open-ended/);
  assert.match(text, /two lines/i);
  assert.doesNotMatch(text, /EXTREMELY DIFFICULT exam-style/);
});

test("buildLibraryTaskInstructions includes exclusion list on retry", () => {
  const text = buildLibraryTaskInstructions("quiz", "ISO 9001:2015", {
    questionCount: 20,
    excludeQuestions: [
      "What is the purpose of the quality policy?",
      "Which evidence demonstrates management review?",
    ],
  });
  assert.match(text, /EXCLUSION LIST/i);
  assert.match(text, /quality policy/i);
  assert.match(text, /management review/i);
});

test("parseGeneratedExamQuestions respects higher limit", () => {
  const md = Array.from({ length: 22 }, (_, i) => {
    return `**Q${i + 1}.** What requirement ${i + 1} must the organization demonstrate for documented information?`;
  }).join("\n");
  const qs5 = parseGeneratedExamQuestions(md, 5);
  const qs20 = parseGeneratedExamQuestions(md, 20);
  assert.equal(qs5.length, 5);
  assert.equal(qs20.length, 20);
});

test("parseGeneratedStarterQuestions keeps short open-ended chips", () => {
  const md = [
    "1. What are the core quality management principles and their benefits?",
    "2. How do fundamental concepts help in developing a quality management system?",
    "3. How do modern trends like circular economy impact quality management?",
    "4. A senior leadership team has established quality objectives compatible with its strategic direction and allocated resources, but process owners treat QMS requirements as a separate compliance activity and customer-impacting processes continue to be managed through informal business practices; based on ISO 9001:2026 Clauses 5.1 and 4.3, how should an auditor determine whether leadership has demonstrated effective integration rather than merely issued policy-level commitments?",
  ].join("\n");
  const qs = parseGeneratedStarterQuestions(md, 5);
  assert.equal(qs.length, 3);
  assert.ok(qs.every((q) => q.length <= 140));
  assert.ok(qs.every((q) => !/how should an auditor/i.test(q)));
});

test("countLibraryQuizQuestions counts unique MCQ blocks", () => {
  const blocks = Array.from({ length: 20 }, (_, i) => {
    return [
      `### Question ${i + 1}`,
      `What is requirement theme ${i + 1} about documented information?`,
      "A) Option one",
      "B) Option two",
      "C) Option three",
      "D) Option four",
      "**Correct answer:** A",
      "**Explanation:** grounded",
    ].join("\n");
  }).join("\n\n");
  const md = `## Quiz — ISO 9001\n\n${blocks}`;
  assert.equal(countLibraryQuizQuestions(md), 20);
  assert.equal(extractLibraryQuizQuestionTexts(md).length, 20);
});

test("libraryQuestionFingerprint is stable and index-independent", () => {
  const a = libraryQuestionFingerprint("What is the Scope?  ");
  const b = libraryQuestionFingerprint("what  is the scope?");
  assert.equal(a, b);
  assert.ok(a.length > 5);
});

test("parseGeneratedStarterQuestions preserves all six supported languages including Arabic and Hindi", () => {
  const samples: Record<string, string[]> = {
    en: [
      "What are the core requirements for compliance management?",
      "How does this standard govern audit objectivity?",
      "What documented information must be maintained?",
    ],
    fr: [
      "Quelles sont les exigences clés de cette norme ?",
      "Comment l'organisation doit-elle démontrer la conformité ?",
      "Quelles informations documentées doivent être tenues à jour ?",
    ],
    es: [
      "¿Cuáles son los requisitos clave de este sistema de gestión?",
      "¿Cómo se evalúa la competencia del equipo auditor?",
      "¿Qué información documentada exige la norma mantener?",
    ],
    it: [
      "Quali sono i requisiti principali di questa norma ISO?",
      "Come deve essere gestita l'imparzialità negli audit?",
      "Quali informazioni documentate devono essere conservate?",
    ],
    ar: [
      "ما هي المتطلبات الأساسية لنظام إدارة الامتثال؟",
      "كيف تضمن الهيئة استقلالية فريق التدقيق؟",
      "ما هي المعلومات الموثقة المطلوبة بموجب هذه المواصفة؟",
    ],
    hi: [
      "अनुपालन प्रबंधन प्रणाली की मुख्य आवश्यकताएँ क्या हैं?",
      "ऑडिट प्रक्रिया में निष्पक्षता कैसे सुनिश्चित की जाती है?",
      "मानक के अनुसार कौन-सी प्रलेखित जानकारी बनाए रखनी आवश्यक है?",
    ],
  };

  for (const [locale, questions] of Object.entries(samples)) {
    const md = questions.map((q, i) => `${i + 1}. ${q}`).join("\n");
    const parsed = parseGeneratedStarterQuestions(md, 5);
    assert.equal(
      parsed.length,
      questions.length,
      `Expected ${questions.length} starter questions preserved for locale=${locale}, got ${parsed.length}`,
    );
  }
});
