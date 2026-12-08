import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import {
  correctAnswerLetter,
  isAcademyQuizAnswerCorrect,
  localizeCategoryRecord,
  localizeCourseRecord,
  localizeISOStandardRecord,
  localizeLessonRecord,
  localizeQuizQuestion,
  localizeVideoRecord,
  resolveCorrectOptionIndex,
  scoreAcademyQuiz,
} from "./contentLocalization";
import {
  buildContentKey,
  looksLikeHtml,
} from "./translationService";
import { SUPPORTED_LOCALES, DEFAULT_LOCALE } from "./locales";

const sampleQuestion = {
  id: "q1",
  quizId: "quiz1",
  question: "Which clause covers documented information?",
  options: [
    "Clause 4.1",
    "Clause 7.5",
    "Clause 9.1",
    "Clause 10.2",
  ],
  answer: "Clause 7.5",
  explanation: "Documented information is addressed in clause 7.5.",
};

describe("Phase 3D Academy content localization helpers", () => {
  it("resolves correct option index from text or letter", () => {
    assert.equal(
      resolveCorrectOptionIndex("Clause 7.5", sampleQuestion.options),
      1,
    );
    assert.equal(resolveCorrectOptionIndex("B", sampleQuestion.options), 1);
    assert.equal(resolveCorrectOptionIndex("b", sampleQuestion.options), 1);
    assert.equal(correctAnswerLetter("Clause 7.5", sampleQuestion.options), "B");
  });

  it("detects HTML for markup-preserving translation", () => {
    assert.equal(looksLikeHtml('<p>Hello <a href="/x">link</a></p>'), true);
    assert.equal(looksLikeHtml("Plain lesson text"), false);
  });

  it("builds stable translation cache keys", () => {
    assert.equal(
      buildContentKey({
        text: "ISO Course",
        contentType: "course",
        contentId: "c1",
        field: "title",
      }),
      "course:c1:title",
    );
  });
});

describe("Quiz integrity across six locales", () => {
  let prevProvider: string | undefined;

  before(() => {
    prevProvider = process.env.TRANSLATION_PROVIDER;
    // Force English passthrough so tests do not call Google
    process.env.TRANSLATION_PROVIDER = "none";
  });

  after(() => {
    if (prevProvider === undefined) delete process.env.TRANSLATION_PROVIDER;
    else process.env.TRANSLATION_PROVIDER = prevProvider;
  });

  for (const locale of SUPPORTED_LOCALES) {
    it(`${locale}: preserves correct-answer identifier and scoring`, async () => {
      const localized = await localizeQuizQuestion(sampleQuestion, locale);
      assert.equal(localized.id, "q1");
      assert.equal(localized.quizId, "quiz1");
      assert.equal(Array.isArray(localized.options), true);
      assert.equal(localized.options?.length, 4);

      if (locale === DEFAULT_LOCALE) {
        assert.equal(localized.answer, "Clause 7.5");
      } else {
        // Non-English responses normalize to stable letter identity
        assert.equal(localized.answer, "B");
        assert.equal(localized.correctAnswer, "B");
        assert.equal((localized as any).correctOptionIndex, 1);
      }

      const options = localized.options as string[];
      const selected = options[1];
      assert.equal(
        isAcademyQuizAnswerCorrect(
          selected,
          String(localized.correctAnswer || localized.answer),
          options,
        ),
        true,
      );

      const score = scoreAcademyQuiz({
        questions: [localized],
        selectedByIndex: [selected],
      });
      assert.equal(score.correctCount, 1);
      assert.equal(score.total, 1);
      assert.equal(score.scorePct, 100);
      assert.equal(score.passed, true);
    });
  }

  it("keeps option order and rejects wrong selection across locales", async () => {
    const fr = await localizeQuizQuestion(sampleQuestion, "fr");
    const es = await localizeQuizQuestion(sampleQuestion, "es");
    assert.equal(fr.answer, es.answer);
    assert.equal((fr as any).correctOptionIndex, (es as any).correctOptionIndex);
    assert.equal(
      isAcademyQuizAnswerCorrect(
        (fr.options as string[])[0],
        String(fr.answer),
        fr.options as string[],
      ),
      false,
    );
  });

  it("preserves letter answer keys without remapping", async () => {
    const q = {
      ...sampleQuestion,
      answer: "C",
    };
    const ar = await localizeQuizQuestion(q, "ar");
    assert.equal(ar.answer, "C");
    assert.equal((ar as any).correctOptionIndex, 2);
  });
});

describe("Course / lesson / category / video localization (provider none)", () => {
  let prevProvider: string | undefined;

  before(() => {
    prevProvider = process.env.TRANSLATION_PROVIDER;
    process.env.TRANSLATION_PROVIDER = "none";
  });

  after(() => {
    if (prevProvider === undefined) delete process.env.TRANSLATION_PROVIDER;
    else process.env.TRANSLATION_PROVIDER = prevProvider;
  });

  it("preserves course ids and logic fields", async () => {
    const course = {
      id: "course1",
      slug: "iso-9001-fundamentals",
      title: "ISO 9001 Fundamentals",
      description: "Learn the basics of quality management.",
      instructor: "Jane Doe",
      director: "John Smith",
      thumbnail: "https://cdn.example/thumb.jpg",
      categoryId: "cat1",
      cpdHours: 8,
      status: "PUBLISHED",
      category: {
        id: "cat1",
        name: "Quality",
        slug: "quality",
        description: "Quality management courses",
      },
    };
    const fr = await localizeCourseRecord(course, "fr");
    assert.equal(fr.id, "course1");
    assert.equal(fr.slug, "iso-9001-fundamentals");
    assert.equal(fr.thumbnail, course.thumbnail);
    assert.equal(fr.categoryId, "cat1");
    assert.equal(fr.cpdHours, 8);
    assert.equal(fr.status, "PUBLISHED");
    assert.equal(fr.category?.id, "cat1");
    assert.equal(fr.category?.slug, "quality");
  });

  it("preserves lesson ids, order, and nested video URL", async () => {
    const lesson = {
      id: "lesson1",
      title: "Introduction",
      content: '<p>Welcome to <a href="https://isobrain.ai">ISOBrain</a>.</p>',
      order: 1,
      courseId: "course1",
      videoId: "vid1",
      video: {
        id: "vid1",
        title: "Intro video",
        description: "Overview",
        videoUrl: "https://cdn.example/video.mp4",
        thumbnail: "https://cdn.example/v.jpg",
        duration: "12:00",
        status: "PUBLISHED",
        views: 10,
        categoryId: null,
      },
      quizzes: [
        {
          id: "quiz1",
          lessonId: "lesson1",
          questions: [sampleQuestion],
        },
      ],
    };
    const it = await localizeLessonRecord(lesson, "it");
    assert.equal(it.id, "lesson1");
    assert.equal(it.order, 1);
    assert.equal(it.courseId, "course1");
    assert.equal(it.videoId, "vid1");
    assert.equal(it.video?.videoUrl, "https://cdn.example/video.mp4");
    assert.equal(it.video?.id, "vid1");
    assert.equal(it.quizzes?.[0]?.id, "quiz1");
    assert.equal(it.quizzes?.[0]?.questions?.[0]?.answer, "B");
    // HTML source preserved when provider unavailable (graceful fallback)
    assert.match(String(it.content), /href="https:\/\/isobrain\.ai"/);
  });

  it("localizes category user-facing fields without changing slug/id", async () => {
    const cat = {
      id: "cat1",
      name: "Information Security",
      slug: "information-security",
      description: "Security courses",
      courseDesc: "Course blurbs",
      standardDesc: "Standards",
      standardSub: "Sub",
      order: 2,
    };
    const hi = await localizeCategoryRecord(cat, "hi");
    assert.equal(hi.id, "cat1");
    assert.equal(hi.slug, "information-security");
    assert.equal(hi.order, 2);
  });

  it("localizes ISO standard title/description without changing ids or file fields", async () => {
    const standard = {
      id: "std1",
      title: "ISO 9001:2015 Quality management systems — Requirements",
      description: "Requirements for a quality management system.",
      summary: "QMS requirements overview",
      fileUrl: "https://cdn.example/iso-9001.pdf",
      fileSize: 1.2,
      downloads: 9,
      categoryId: "cat1",
      status: "ACTIVE",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
      category: {
        id: "cat1",
        name: "Quality Management Systems",
        slug: "quality-management-systems",
        standardSub: "Delivering Consistent Excellence",
        standardDesc: "QMS category description",
        order: 1,
      },
    };
    const es = await localizeISOStandardRecord(standard, "es");
    assert.equal(es.id, "std1");
    assert.equal(es.fileUrl, standard.fileUrl);
    assert.equal(es.fileSize, 1.2);
    assert.equal(es.downloads, 9);
    assert.equal(es.categoryId, "cat1");
    assert.equal(es.status, "ACTIVE");
    assert.equal(es.category.id, "cat1");
    assert.equal(es.category.slug, "quality-management-systems");
    assert.equal(es.category.order, 1);
  });

  it("English locale leaves ISO standard records unchanged", async () => {
    const standard = {
      id: "std1",
      title: "Keep English Title",
      description: "Keep English Description",
      fileUrl: "https://cdn.example/a.pdf",
      categoryId: "cat1",
      status: "ACTIVE",
    };
    const en = await localizeISOStandardRecord(standard, "en");
    assert.equal(en.title, "Keep English Title");
    assert.equal(en.description, "Keep English Description");
    assert.equal(en.fileUrl, standard.fileUrl);
  });

  it("preserves video media fields", async () => {
    const video = {
      id: "vid1",
      title: "Clause walkthrough",
      description: "Detailed walkthrough",
      videoUrl: "https://cdn.example/v.mp4",
      thumbnail: null,
      duration: "05:00",
      status: "PUBLISHED",
      views: 3,
      categoryId: "cat1",
    };
    const ar = await localizeVideoRecord(video, "ar");
    assert.equal(ar.id, "vid1");
    assert.equal(ar.videoUrl, video.videoUrl);
    assert.equal(ar.duration, "05:00");
    assert.equal(ar.views, 3);
    assert.equal(ar.status, "PUBLISHED");
  });

  it("English locale leaves records unchanged", async () => {
    const course = {
      id: "c1",
      title: "Keep English",
      description: "Unchanged",
      instructor: "A",
      slug: "keep-english",
    };
    const en = await localizeCourseRecord(course, "en");
    assert.equal(en.title, "Keep English");
    assert.equal(en.description, "Unchanged");
  });

  it("invalid locale falls back to English behavior", async () => {
    const course = {
      id: "c1",
      title: "Keep English",
      description: "Unchanged",
      instructor: "A",
      slug: "keep-english",
    };
    const out = await localizeCourseRecord(course, "de");
    assert.equal(out.title, "Keep English");
  });
});
