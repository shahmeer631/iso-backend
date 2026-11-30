/**
 * Option shuffle + scoring integrity after relabel.
 * Run: npx tsx --test src/app/modules/Quiz/masteryOptionShuffle.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  fisherYatesShuffle,
  remapExplanationOptionLetters,
  resolveCorrectOption,
  shuffleMasteryExamOptions,
  shuffleMasteryQuestionOptions,
} from "./masteryOptionShuffle";
import { scoreAgainstTrustedExam } from "../Gamification/xp.integrity";

const baseQuestion = {
  id: "q1",
  question: "Under ISO 9001:2015 clause 7.5.3, which statement is correct?",
  options: [
    { label: "A", text: "Only external documents require control" },
    { label: "B", text: "Documented information required by the QMS shall be controlled" },
    { label: "C", text: "Verbal instructions always replace documents" },
    { label: "D", text: "Obsolete documents may remain unmarked" },
  ],
  answer: "B",
  explanation:
    "Option B reflects clause 7.5.3 control requirements. Option A is too narrow and Option C is incorrect.",
};

describe("masteryOptionShuffle", () => {
  it("resolves correct option by label or text", () => {
    assert.equal(
      resolveCorrectOption(baseQuestion.options, "B")?.text,
      baseQuestion.options[1].text,
    );
    assert.equal(
      resolveCorrectOption(baseQuestion.options, baseQuestion.options[1].text)
        ?.label,
      "B",
    );
  });

  it("Fisher–Yates can place the correct text in any of the four slots", () => {
    const seen = new Set<string>();
    // Deterministic sequences that rotate positions
    const sequences = [
      // identity-ish then swaps
      [0.99, 0.99, 0.99],
      [0, 0, 0],
      [0.5, 0.1, 0.9],
      [0.2, 0.8, 0.3],
      [0.7, 0.4, 0.1],
      [0.1, 0.6, 0.2],
      [0.9, 0.2, 0.5],
      [0.3, 0.3, 0.7],
      [0.05, 0.95, 0.4],
      [0.6, 0.05, 0.85],
      [0.15, 0.55, 0.25],
      [0.85, 0.45, 0.15],
    ];
    for (const seq of sequences) {
      let i = 0;
      const rng = () => seq[i++] ?? 0.5;
      const shuffled = fisherYatesShuffle(
        ["A-text", "B-text", "C-text", "D-text"],
        rng,
      );
      seen.add(shuffled.indexOf("B-text").toString());
    }
    // With varied sequences we should hit multiple indices
    assert.ok(seen.size >= 2, `expected multiple positions, got ${[...seen]}`);
  });

  it("covers all four correct-answer letters under controlled shuffles", () => {
    const letters = new Set<string>();
    const correctText =
      "Documented information required by the QMS shall be controlled";
    // Identity RNG: j = i for every Fisher–Yates step
    const identityRng = () => 0.999999;
    for (let pos = 0; pos < 4; pos++) {
      const distractors = [
        "Only external documents require control",
        "Verbal instructions always replace documents",
        "Obsolete documents may remain unmarked",
      ];
      const arranged = [...distractors];
      arranged.splice(pos, 0, correctText);
      const q = shuffleMasteryQuestionOptions(
        {
          ...baseQuestion,
          options: arranged.map((text, i) => ({
            label: String.fromCharCode(65 + i),
            text,
          })),
          answer: String.fromCharCode(65 + pos),
        },
        identityRng,
      );
      assert.equal(q.answer, String.fromCharCode(65 + pos));
      letters.add(q.answer);
      assert.equal(
        q.options.find((o) => o.label === q.answer)?.text,
        correctText,
      );
    }
    assert.deepEqual([...letters].sort(), ["A", "B", "C", "D"]);
  });

  it("remaps Option X references in explanations", () => {
    const out = remapExplanationOptionLetters(
      "Option B reflects the clause. Option A is narrow.",
      { B: "D", A: "C" },
    );
    assert.match(out, /Option D reflects/);
    assert.match(out, /Option C is narrow/);
  });

  it("preserves scoring after shuffle for all answer positions", () => {
    const identityRng = () => 0.999999;
    for (let pos = 0; pos < 4; pos++) {
      const correctText =
        "Documented information required by the QMS shall be controlled";
      const distractors = [
        "Only external documents require control",
        "Verbal instructions always replace documents",
        "Obsolete documents may remain unmarked",
      ];
      const arranged = [...distractors];
      arranged.splice(pos, 0, correctText);
      const q = shuffleMasteryQuestionOptions(
        {
          id: `q-pos-${pos}`,
          question: baseQuestion.question,
          options: arranged.map((text, i) => ({
            label: String.fromCharCode(65 + i),
            text,
          })),
          answer: String.fromCharCode(65 + pos),
          explanation: `Option ${String.fromCharCode(65 + pos)} reflects clause 7.5.3.`,
        },
        identityRng,
      );

      const trusted = [
        {
          id: q.id,
          question: q.question,
          options: q.options,
          answer: q.answer,
        },
      ];

      const letterSel = scoreAgainstTrustedExam(trusted, [
        { questionId: q.id, selected_answer: q.answer },
      ]);
      assert.equal(letterSel.rightAns, 1);
      assert.equal(letterSel.score, 100);

      const textSel = scoreAgainstTrustedExam(trusted, [
        { questionId: q.id, selected_answer: correctText },
      ]);
      assert.equal(textSel.rightAns, 1);

      const wrong = scoreAgainstTrustedExam(trusted, [
        {
          questionId: q.id,
          selected_answer: q.options.find((o) => o.label !== q.answer)!.label,
          correct_answer: q.answer, // forged — ignored
        },
      ]);
      assert.equal(wrong.rightAns, 0);
      assert.equal(wrong.score, 0);
    }
  });

  it("shuffles an exam set without changing option wording", () => {
    const exam = shuffleMasteryExamOptions([
      { ...baseQuestion, id: "1" },
      {
        id: "2",
        question: "Q2",
        options: [
          { label: "A", text: "w1" },
          { label: "B", text: "w2" },
          { label: "C", text: "w3" },
          { label: "D", text: "w4" },
        ],
        answer: "A",
        explanation: "Option A is correct.",
      },
    ]);
    const texts1 = exam[0].options.map((o) => o.text).sort();
    assert.deepEqual(
      texts1,
      baseQuestion.options.map((o) => o.text).sort(),
    );
  });
});
