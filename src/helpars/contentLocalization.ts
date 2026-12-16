/**
 * Schema-aware localization for Academy DB content (Phase 3D).
 * Preserves IDs, answer keys, scores, URLs, and relationships;
 * translates user-facing fields only via the shared Google Translate cache.
 */

import {
  translateBatch,
  translateUserFacingFields,
} from "./translationService";
import {
  DEFAULT_LOCALE,
  normalizeLocale,
  resolveContentRequestLocale,
  type AppLocale,
  type LocaleRequestLike,
} from "./locales";

export { resolveContentRequestLocale };

const LETTER_RE = /^[A-D]$/i;

/** Resolve which option is correct from letter label or matching option text. */
export function resolveCorrectOptionIndex(
  answer: unknown,
  options: unknown,
): number {
  const ans = String(answer ?? "").trim();
  if (!ans) return -1;

  const list = Array.isArray(options)
    ? options.map((o) => String(o ?? ""))
    : options && typeof options === "object"
      ? Object.values(options as Record<string, unknown>).map((o) =>
          String(o ?? ""),
        )
      : [];

  if (LETTER_RE.test(ans)) {
    const idx = ans.toUpperCase().charCodeAt(0) - 65;
    return idx >= 0 && idx < list.length ? idx : -1;
  }

  const byText = list.findIndex(
    (o) => o.trim().toLowerCase() === ans.toLowerCase(),
  );
  return byText;
}

/** Stable A–D identifier for the correct option (empty when unresolved). */
export function correctAnswerLetter(
  answer: unknown,
  options: unknown,
): string {
  const idx = resolveCorrectOptionIndex(answer, options);
  if (idx < 0) {
    const raw = String(answer ?? "").trim();
    return LETTER_RE.test(raw) ? raw.toUpperCase() : raw;
  }
  return String.fromCharCode(65 + idx);
}

/**
 * Mirror of Academy FE quiz grading (selected option text vs correct key).
 * Used in tests to prove scoring is identical across locales.
 */
export function isAcademyQuizAnswerCorrect(
  selected: string,
  correct: string,
  options: string[] = [],
): boolean {
  const sel = String(selected || "").trim();
  const ans = String(correct || "").trim();
  if (!sel || !ans) return false;
  if (sel === ans || sel.toLowerCase() === ans.toLowerCase()) return true;
  const letterMatch = LETTER_RE.exec(ans);
  if (letterMatch) {
    const idx = letterMatch[0].toUpperCase().charCodeAt(0) - 65;
    const byLetter = options[idx];
    if (byLetter && byLetter.trim().toLowerCase() === sel.toLowerCase()) {
      return true;
    }
  }
  const optIdx = options.findIndex(
    (o) => String(o).trim().toLowerCase() === sel.toLowerCase(),
  );
  if (optIdx >= 0) {
    const label = String.fromCharCode(65 + optIdx);
    if (label === ans.toUpperCase()) return true;
  }
  return false;
}

export function scoreAcademyQuiz(params: {
  questions: Array<{
    answer?: string;
    correctAnswer?: string;
    options?: string[];
  }>;
  selectedByIndex: string[];
  passMark?: number;
}): {
  correctCount: number;
  total: number;
  scorePct: number;
  passed: boolean;
} {
  const passMark = params.passMark ?? 0.5;
  const total = params.questions.length;
  let correctCount = 0;
  for (let i = 0; i < total; i++) {
    const q = params.questions[i];
    const correct = String(q.correctAnswer || q.answer || "");
    const options = Array.isArray(q.options) ? q.options : [];
    if (
      isAcademyQuizAnswerCorrect(
        params.selectedByIndex[i] || "",
        correct,
        options,
      )
    ) {
      correctCount += 1;
    }
  }
  const scorePct = total ? Math.round((correctCount / total) * 100) : 0;
  return {
    correctCount,
    total,
    scorePct,
    passed: total ? correctCount / total >= passMark : false,
  };
}

export async function localizeCategoryRecord<T extends Record<string, any>>(
  category: T,
  locale: string,
): Promise<T> {
  const target = normalizeLocale(locale);
  if (!category || target === DEFAULT_LOCALE) return category;
  return translateUserFacingFields(
    category,
    ["name", "description", "courseDesc", "standardDesc", "standardSub"],
    target,
    { contentType: "category", contentId: String(category.id || category.slug || "") },
  );
}

export async function localizeVideoRecord<T extends Record<string, any>>(
  video: T,
  locale: string,
): Promise<T> {
  const target = normalizeLocale(locale);
  if (!video || target === DEFAULT_LOCALE) return video;

  let out: Record<string, any> = await translateUserFacingFields(
    video,
    ["title", "description"],
    target,
    { contentType: "video", contentId: String(video.id || "") },
  );

  // Preserve media / logic fields explicitly
  out = {
    ...out,
    id: video.id,
    videoUrl: video.videoUrl,
    thumbnail: video.thumbnail,
    duration: video.duration,
    status: video.status,
    views: video.views,
    categoryId: video.categoryId,
  };

  if (out.category && typeof out.category === "object") {
    out.category = await localizeCategoryRecord(out.category, target);
  }

  if (Array.isArray(out.lessons)) {
    out.lessons = await Promise.all(
      out.lessons.map((lesson: any) => localizeLessonRecord(lesson, target)),
    );
  }

  return out as T;
}

export async function localizeCourseRecord<T extends Record<string, any>>(
  course: T,
  locale: string,
): Promise<T> {
  const target = normalizeLocale(locale);
  if (!course || target === DEFAULT_LOCALE) return course;

  let out: Record<string, any> = await translateUserFacingFields(
    course,
    ["title", "description", "instructor", "director"],
    target,
    { contentType: "course", contentId: String(course.id || "") },
  );

  out = {
    ...out,
    id: course.id,
    slug: course.slug,
    thumbnail: course.thumbnail,
    categoryId: course.categoryId,
    cpdHours: course.cpdHours,
    status: course.status,
    isoStandardId: (course as any).isoStandardId,
  };

  if (out.category && typeof out.category === "object") {
    out.category = await localizeCategoryRecord(out.category, target);
  }

  return out as T;
}

/**
 * Library ISO Standard catalog record (list + detail).
 * Translates user-facing title/description/summary only.
 * Preserves IDs, file URLs, sizes, downloads, status, categoryId, and timestamps.
 */
export async function localizeISOStandardRecord<T extends Record<string, any>>(
  standard: T,
  locale: string,
): Promise<T> {
  const target = normalizeLocale(locale);
  if (!standard || target === DEFAULT_LOCALE) return standard;

  let out: Record<string, any> = await translateUserFacingFields(
    standard,
    ["title", "description", "summary"],
    target,
    { contentType: "iso_standard", contentId: String(standard.id || "") },
  );

  out = {
    ...out,
    id: standard.id,
    fileUrl: standard.fileUrl,
    fileSize: standard.fileSize,
    downloads: standard.downloads,
    categoryId: standard.categoryId,
    status: standard.status,
    createdAt: standard.createdAt,
    updatedAt: standard.updatedAt,
    ...(standard.isoCode !== undefined ? { isoCode: standard.isoCode } : {}),
    ...(standard.version !== undefined ? { version: standard.version } : {}),
  };

  if (out.category && typeof out.category === "object") {
    out.category = await localizeCategoryRecord(out.category, target);
  }

  return out as T;
}

export async function localizeLessonRecord<T extends Record<string, any>>(
  lesson: T,
  locale: string,
): Promise<T> {
  const target = normalizeLocale(locale);
  if (!lesson || target === DEFAULT_LOCALE) return lesson;

  let out: Record<string, any> = await translateUserFacingFields(
    lesson,
    ["title", "content"],
    target,
    { contentType: "lesson", contentId: String(lesson.id || "") },
  );

  out = {
    ...out,
    id: lesson.id,
    order: lesson.order,
    courseId: lesson.courseId,
    videoId: lesson.videoId,
    chapterId: lesson.chapterId,
    pdfUrl: (lesson as any).pdfUrl,
    isLocked: (lesson as any).isLocked,
    isFreePreview: (lesson as any).isFreePreview,
    freeAccessRank: (lesson as any).freeAccessRank,
  };

  if (out.video && typeof out.video === "object") {
    out.video = await localizeVideoRecord(out.video, target);
  }

  if (Array.isArray(out.quizzes)) {
    out.quizzes = await Promise.all(
      out.quizzes.map((quiz: any) => localizeQuizRecord(quiz, target)),
    );
  }

  return out as T;
}

/**
 * Localize quiz question text + options. Correct-answer identity is preserved
 * as a stable A–D letter (derived from the original answer key / option text).
 * Option order is unchanged. IDs are never rewritten.
 */
export async function localizeQuizQuestion<
  T extends {
    id?: string;
    quizId?: string;
    question?: string;
    options?: string[] | Record<string, string>;
    answer?: string;
    correctAnswer?: string;
    explanation?: string;
    hint?: string;
  },
>(question: T, locale: string): Promise<T> {
  const target = normalizeLocale(locale);
  if (!question || target === DEFAULT_LOCALE) return question;

  const originalOptions = question.options;
  const originalAnswer = question.answer ?? question.correctAnswer;
  const correctIndex = resolveCorrectOptionIndex(
    originalAnswer,
    originalOptions,
  );
  const answerLetter = correctAnswerLetter(originalAnswer, originalOptions);

  const contentId = String(question.id || "");
  const texts: Array<{ text: string; field: string }> = [];

  if (question.question) {
    texts.push({ text: question.question, field: "question" });
  }
  if (question.explanation) {
    texts.push({ text: question.explanation, field: "explanation" });
  }
  if (question.hint) {
    texts.push({ text: question.hint, field: "hint" });
  }

  const optionEntries: Array<{ key: string; text: string }> = [];
  if (Array.isArray(question.options)) {
    question.options.forEach((t, i) => {
      optionEntries.push({ key: String(i), text: String(t) });
      texts.push({ text: String(t), field: `option:${i}` });
    });
  } else if (question.options && typeof question.options === "object") {
    Object.entries(question.options).forEach(([key, text]) => {
      optionEntries.push({ key, text: String(text) });
      texts.push({ text: String(text), field: `option:${key}` });
    });
  }

  if (!texts.length) {
    return {
      ...question,
      answer: answerLetter || question.answer,
      correctAnswer: answerLetter || question.correctAnswer || question.answer,
      correctOptionIndex: correctIndex >= 0 ? correctIndex : undefined,
      _localization: {
        locale: target,
        status: "review_required",
        answerKeyPreserved: true,
      },
    } as T;
  }

  const results = await translateBatch(
    texts.map((t) => ({
      text: t.text,
      targetLocale: target,
      sourceLocale: DEFAULT_LOCALE,
      contentType: "quiz_question",
      contentId,
      field: t.field,
      reviewRequired: true,
    })),
  );

  const out: any = { ...question };
  let ri = 0;
  if (question.question) {
    out.question = results[ri++]?.text ?? question.question;
  }
  if (question.explanation) {
    out.explanation = results[ri++]?.text ?? question.explanation;
  }
  if (question.hint) {
    out.hint = results[ri++]?.text ?? question.hint;
  }

  if (Array.isArray(question.options)) {
    out.options = question.options.map((_, i) => results[ri++]?.text ?? _);
  } else if (question.options && typeof question.options === "object") {
    const next: Record<string, string> = {};
    for (const entry of optionEntries) {
      next[entry.key] = results[ri++]?.text ?? entry.text;
    }
    out.options = next;
  }

  // Stable correct-answer identifier (letter). Never invent a new correct index.
  out.id = question.id;
  out.quizId = question.quizId;
  out.answer = answerLetter || question.answer;
  out.correctAnswer = answerLetter || question.correctAnswer || question.answer;
  if (correctIndex >= 0) out.correctOptionIndex = correctIndex;
  out._localization = {
    locale: target,
    status: "review_required",
    answerKeyPreserved: true,
    correctOptionIndex: correctIndex >= 0 ? correctIndex : null,
  };

  return out as T;
}

export async function localizeQuizRecord<T extends Record<string, any>>(
  quiz: T,
  locale: string,
): Promise<T> {
  const target = normalizeLocale(locale);
  if (!quiz || target === DEFAULT_LOCALE) return quiz;

  const out: any = {
    ...quiz,
    id: quiz.id,
    lessonId: quiz.lessonId,
  };

  if (Array.isArray(quiz.questions)) {
    out.questions = await Promise.all(
      quiz.questions.map((q: any) => localizeQuizQuestion(q, target)),
    );
  }

  return out as T;
}

/** Full course detail tree: course + category + lessons (+ video + quizzes). */
export async function localizeCourseDetailTree<T extends Record<string, any>>(
  course: T,
  locale: string,
): Promise<T> {
  const target = normalizeLocale(locale);
  if (!course || target === DEFAULT_LOCALE) return course;

  let out = await localizeCourseRecord(course, target);
  if (out.isoStandard && typeof out.isoStandard === "object") {
    out = {
      ...out,
      isoStandard: await localizeISOStandardRecord(out.isoStandard, target),
    };
  }
  if (Array.isArray(out.lessons)) {
    out = {
      ...out,
      lessons: await Promise.all(
        out.lessons.map((lesson: any) => localizeLessonRecord(lesson, target)),
      ),
    };
  }
  return out;
}

export function readAcademyLocale(req: LocaleRequestLike): AppLocale {
  return resolveContentRequestLocale(req);
}
