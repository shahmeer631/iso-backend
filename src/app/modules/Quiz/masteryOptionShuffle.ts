/**
 * Post-generation option shuffling for Mastery Lab MCQs.
 * Relabel A–D after a Fisher–Yates shuffle so the correct-answer letter
 * is not left to the AI model's position habits.
 */

export type ShuffleableOption = { label: string; text: string };

export type ShuffleableQuestion = {
  options: ShuffleableOption[];
  answer: string;
  explanation?: string;
};

const LABELS = ["A", "B", "C", "D"] as const;

const normalize = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");

/** Resolve which option is currently marked correct (by label or full text). */
export const resolveCorrectOption = (
  options: ShuffleableOption[],
  answer: string,
): ShuffleableOption | null => {
  const a = normalize(answer || "");
  if (!a || !options.length) return null;
  const byLabel = options.find((o) => normalize(o.label) === a);
  if (byLabel) return byLabel;
  const byText = options.find((o) => normalize(o.text) === a);
  return byText || null;
};

/** Fisher–Yates shuffle (mutates a copy). */
export const fisherYatesShuffle = <T>(
  items: T[],
  random: () => number = Math.random,
): T[] => {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
};

/**
 * Remap "Option A/B/C/D" references in an explanation after labels change.
 * Uses a two-pass temp token to avoid A→B→C collisions.
 */
export const remapExplanationOptionLetters = (
  explanation: string,
  letterMap: Record<string, string>,
): string => {
  let text = String(explanation || "");
  if (!text) return text;

  const entries = Object.entries(letterMap).filter(
    ([from, to]) => from && to && from.toUpperCase() !== to.toUpperCase(),
  );
  if (!entries.length) return text;

  for (const [from] of entries) {
    const F = from.toUpperCase();
    const token = `\u0000OPT${F}\u0000`;
    text = text.replace(
      new RegExp(`\\b([Oo]ption)\\s+${F}\\b`, "g"),
      `$1 ${token}`,
    );
    text = text.replace(new RegExp(`\\(${F}\\)`, "g"), `(${token})`);
  }
  for (const [from, to] of entries) {
    const token = `\u0000OPT${from.toUpperCase()}\u0000`;
    text = text.split(token).join(to.toUpperCase());
  }
  return text;
};

/**
 * Shuffle option order, re-label A–D, update answer to the new correct label,
 * and remap explanation "Option X" references.
 * Option wording is preserved exactly.
 */
export const shuffleMasteryQuestionOptions = <T extends ShuffleableQuestion>(
  question: T,
  random: () => number = Math.random,
): T => {
  const options = (question.options || [])
    .map((o) => ({
      label: String(o.label || "").trim().toUpperCase(),
      text: String(o.text ?? ""),
    }))
    .filter((o) => o.text.length > 0);

  if (options.length !== 4) {
    return question;
  }

  const correct = resolveCorrectOption(options, question.answer);
  if (!correct) {
    return question;
  }
  const correctText = correct.text;

  const shuffledTexts = fisherYatesShuffle(
    options.map((o) => o.text),
    random,
  );
  const relabeled: ShuffleableOption[] = shuffledTexts.map((text, i) => ({
    label: LABELS[i],
    text,
  }));

  const newCorrect = relabeled.find((o) => o.text === correctText);
  if (!newCorrect) {
    return question;
  }

  const letterMap: Record<string, string> = {};
  for (const old of options) {
    const neu = relabeled.find((o) => o.text === old.text);
    if (neu && old.label) {
      letterMap[old.label.toUpperCase()] = neu.label;
    }
  }

  return {
    ...question,
    options: relabeled,
    answer: newCorrect.label,
    explanation: remapExplanationOptionLetters(
      String(question.explanation || ""),
      letterMap,
    ),
  };
};

/** Shuffle every question independently (exam-level position diversification). */
export const shuffleMasteryExamOptions = <T extends ShuffleableQuestion>(
  questions: T[],
  random: () => number = Math.random,
): T[] => questions.map((q) => shuffleMasteryQuestionOptions(q, random));
