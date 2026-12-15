import axios from "axios";
import { randomUUID } from "crypto";
import httpStatus from "http-status";
import prisma from "../../../shared/prisma";
import FormData from "form-data";
import ApiError from "../../../errors/ApiErrors";
import { TrustedExamQuestion } from "../Gamification/xp.integrity";
import {
  filterValidatedMasteryQuestions,
  minimumAcceptedQuestions,
  selectKnowledgePublishSet,
} from "./masteryQuestionValidation";
import {
  MASTERY_DEFAULT_DIFFICULTY,
  normalizeQuizDifficulty,
} from "./quizDifficulty";
import {
  hashQuestionStem,
  loadPriorQuestionHashes,
  recordQuestionHistory,
  stashQuestionBank,
  tryServeFromQuestionBank,
} from "./masteryQuestionBank";
import {
  getActiveMasteryCampaign,
  MASTERY_ACTIVE_CAMPAIGN_ID,
} from "./masteryCampaign";
import {
  buildKnowledgeCategoryPromptBlock,
  inferKnowledgeCategoryFromContent,
  MASTERY_KNOWLEDGE_CATEGORIES,
  normalizeKnowledgeCategory,
} from "./masteryKnowledgeCategories";
import {
  buildCategoryFamilyExamTitle,
  isSingleStandardExamTitle,
  pickMustKnowGoodToKnowCategories,
} from "./masteryMustKnowGoodToKnow";
import {
  MASTERY_COMPETENCY_DOMAINS,
  MASTERY_MAX_AUDIT_RATIO,
  MASTERY_MIN_AUDIT_RATIO,
  buildCompetencyDomainPromptBlock,
  isAuditorFocusedProfile,
  normalizeCompetencyDomain,
  resolveCompetencyDomain,
} from "./masteryCompetencyDomains";
import { shuffleMasteryExamOptions } from "./masteryOptionShuffle";

export { MASTERY_DEFAULT_DIFFICULTY, normalizeQuizDifficulty };
export { getActiveMasteryCampaign, MASTERY_ACTIVE_CAMPAIGN_ID };

/**
 * Entry / Senior / Manager are professional roles — NOT difficulty tiers.
 * All levels remain EXTREMELY DIFFICULT / EXPERT knowledge examinations.
 */
const ROLE_FOCUS_BY_LEVEL: Record<string, string> = {
  Entry: [
    "ROLE FOCUS — ENTRY: Emphasize fundamental standard concepts, basic terminology, core requirements,",
    "straightforward practical application, and basic organizational responsibilities.",
    "Use simple but meaningful workplace scenarios (process staff, document control, basic monitoring) —",
    "NOT strategic top-management / board-level decision vignettes.",
    "Still clause-grounded and professionally challenging — not beginner trivia.",
    "Include a small share of straightforward internal-audit / evidence concepts when the standard supports them,",
    "but do NOT default to NC-grading stems.",
  ].join(" "),
  Intermediate: [
    "ROLE FOCUS — INTERMEDIATE: Applying requirements, process understanding, risk-based thinking,",
    "and practical operational decisions. Mix knowledge probes with short applied scenarios.",
    "Cover implementation, planning, operations, and performance — not primarily auditing conclusions.",
  ].join(" "),
  Senior: [
    "ROLE FOCUS — SENIOR: Strategic decisions, complex scenarios, organizational effectiveness,",
    "integration across clauses, and advanced interpretation. Test how requirements are implemented,",
    "governed, measured, and improved — still clause-grounded, never generic best practice.",
    "Limit pure audit-conclusion items; prefer management, risk, performance, and improvement decisions.",
  ].join(" "),
  Manager: [
    "ROLE FOCUS — MANAGER: Organizational implementation, process coordination, risk-based decisions,",
    "leadership accountability, management review, and system integration.",
    "Still require specific ISO knowledge — never soft leadership platitudes or common-sense advice.",
    "Do NOT fill the exam with auditor NC-classification stems.",
  ].join(" "),
};

const resolveRoleFocus = (managementLevel: string): string => {
  const key = String(managementLevel || "").trim();
  if (ROLE_FOCUS_BY_LEVEL[key]) return ROLE_FOCUS_BY_LEVEL[key];
  const lower = key.toLowerCase();
  if (lower.includes("entry") || lower.includes("junior") || lower.includes("associate")) {
    return ROLE_FOCUS_BY_LEVEL.Entry;
  }
  if (
    lower.includes("intermediate") ||
    lower.includes("mid") ||
    lower.includes("professional")
  ) {
    return ROLE_FOCUS_BY_LEVEL.Intermediate;
  }
  if (lower.includes("manager") || lower.includes("director") || lower.includes("executive")) {
    return ROLE_FOCUS_BY_LEVEL.Manager;
  }
  if (lower.includes("senior") || lower.includes("lead") || lower.includes("specialist")) {
    return ROLE_FOCUS_BY_LEVEL.Senior;
  }
  return ROLE_FOCUS_BY_LEVEL.Senior;
};

const EXPERT_DIFFICULTY_INSTRUCTIONS = [
  "Generate professionally challenging ISO COMPETENCY MCQs grounded in the ISOBrain category_standard_catalog.",
  "CLAUSE GROUNDING (MANDATORY): Start EVERY question stem directly with \"Under ISO <number>:<year> clause <x.y>, ...\" (explicit numeric clause such as clause 4.1, 6.1.2, 7.5.3, 8.2, 9.3, 10.2). Questions missing an explicit numeric clause in the stem are rejected. Combine direct interpretative probes and brief applied scenarios (<=85 words), avoiding long crisis stories, beginner definitions, and bracketed metadata prefixes.",
  "EDITIONS (HARD): Cite ONLY the latest edition years in category_standard_catalog (e.g. ISO 14001:2026, ISO 9001:2026 — never withdrawn 2015 when 2026 is listed).",
  "CATEGORY COVERAGE: Distribute ~2/3 from must_know_categories and ~1/3 from good_to_know_categories across multiple distinct ISO numbers inside each family — never fixate on one standard.",
  "CLAUSE-IN-OPTIONS: When testing which clause applies, every option A-D must name a concrete clause.",
  "FIELDS: Every question must include question, options (A-D), correct_answer, explanation (>=60 chars citing the exact standard and clause), standard, version, clause, subclause, primary_knowledge_category (one of the 14 slugs), competency_domain (one of the 10 slugs; keep auditing ~10-20% and cover planning, performance, improvement, risk, implementation, operations, leadership, context), iso_standard_category.",
  "ANTI-GUESSABILITY (HARD): Provide 4 plausible A-D options of similar length/specificity (<=22 words each). No absolutes (always/never/all/none), no all/none of the above, no noticeably longer correct option.",
  "Paraphrase requirements; do not fabricate clause numbers.",
].join(" ");

/** Hardcoded post-exam upsell destinations from Mastery Lab implementation plan. */
export const MASTERY_UPSELL_URLS = {
  library: "https://isobrain.ai/en/library/iso-standards",
  academy: "https://isobrain.ai/en/academy",
  ai_assistant: "https://isobrain.ai/en/ai-assistant-home",
} as const;

const generateQuizAndSave = async (lessonId: string, payload: any) => {
  // check lesson exists
  const lesson = await prisma.lesson.findUnique({
    where: { id: lessonId },
  });

  if (!lesson) {
    throw new Error("Lesson not found");
  }

  // call AI API
  const aiResponse = await axios.post(
    process.env.AI_BASE_URL + "/quiz/generate",
    payload,
  );

  const data = aiResponse.data;

  // delete old quiz if exists (optional but clean)
  const existingQuiz = await prisma.quiz.findUnique({
    where: { lessonId },
  });

  if (existingQuiz) {
    await prisma.quizQuestion.deleteMany({
      where: { quizId: existingQuiz.id },
    });

    await prisma.quiz.delete({
      where: { id: existingQuiz.id },
    });
  }

  // create quiz
  const quiz = await prisma.quiz.create({
    data: {
      lessonId,
    },
  });

  // format questions
  const formattedQuestions = data.questions.map((q: any) => ({
    quizId: quiz.id,
    question: q.question,
    options: Object.values(q.options),
    answer: q.correct_answer,
  }));

  // save questions
  await prisma.quizQuestion.createMany({
    data: formattedQuestions,
  });

  return quiz;
};

// const generateQuiz = async (payload: any) => {
//   const { context, num_questions, difficulty } = payload;

//   // 🔥 parse context
//   let parsedContext: any = {};

//   if (typeof context === "string") {
//     try {
//       parsedContext = JSON.parse(context);
//     } catch {
//       parsedContext = { categoryName: context };
//     }
//   } else {
//     parsedContext = context || {};
//   }

//   const categoryName = parsedContext?.categoryName;

//   if (!categoryName) {
//     throw new Error("Category name is required in context");
//   }

//   // 🔥 find category
//   const category = await prisma.category.findFirst({
//     where: {
//       name: {
//         equals: categoryName,
//         mode: "insensitive",
//       },
//     },
//   });

//   if (!category) {
//     throw new Error("Category not found");
//   }

//   // 🔥 get ISO files
//   const standards = await prisma.iSOStandard.findMany({
//     where: { categoryId: category.id },
//   });

//   if (!standards.length) {
//     throw new Error("No ISO files found for this category");
//   }

//   // 🔥 pick random 2
//   const shuffled = standards.sort(() => 0.5 - Math.random());
//   const selectedFiles = shuffled.slice(0, 2);

//   const formData = new FormData();

//   formData.append("context", JSON.stringify(parsedContext));
//   formData.append("num_questions", num_questions || 5);
//   formData.append("difficulty", difficulty || "easy");

//   // 🔥 download files
//   for (const file of selectedFiles) {
//     if (!file.fileUrl) continue;

//     const fileRes = await axios.get(file.fileUrl, {
//       responseType: "arraybuffer",
//     });

//     formData.append("files", Buffer.from(fileRes.data), {
//       filename: `${file.title}.pdf`,
//     });
//   }

//   // 🔥 call AI
//   const aiResponse = await axios.post(
//     `${process.env.AI_BASE_URL}/quiz/generate`,
//     formData,
//     {
//       headers: formData.getHeaders(),
//     },
//   );

//   return aiResponse.data;
// };

const isUsableFileUrl = (url?: string | null) => {
  if (!url) return false;
  const lower = url.toLowerCase();
  // Skip known placeholder / broken assets that hang downloads
  if (lower.includes("/example.pdf")) return false;
  if (lower.endsWith("example.pdf")) return false;
  return /^https?:\/\//i.test(url);
};

const persistMasteryExamSession = async (params: {
  userId?: string | null;
  guestId?: string | null;
  questions: TrustedExamQuestion[];
  metadata: Record<string, unknown>;
}) => {
  const session = await prisma.masteryExamSession.create({
    data: {
      userId: params.userId || null,
      guestId: params.guestId || null,
      questions: params.questions as object[],
      metadata: params.metadata as object,
    },
  });
  return session.id;
};

/** AI /quiz/generate accepts <= 30; parallel smaller batches reduce decode time and JSON errors. */
const AI_MAX_QUESTIONS = 30;
const AI_SAFE_BATCH_SIZE = 15;
const AI_PARALLEL_BATCH_COUNT_LARGE = 4;
const AI_REQUEST_TIMEOUT_MS = 90_000;
const AI_MAX_ATTACHED_FILES = 5;

const SUGGESTION_CACHE_TTL_MS = 1000 * 60 * 60 * 6;
const suggestionCache = new Map<
  string,
  { expiresAt: number; suggestions: any[] }
>();

type AttachedQuizFile = {
  title: string;
  buffer: Buffer;
  filename: string;
};

const formatAiErrorDetail = (aiErr: any): string => {
  const responseData = aiErr?.response?.data;
  const detail =
    responseData?.message ||
    responseData?.error ||
    responseData?.detail ||
    aiErr?.message ||
    "Quiz generation failed";
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return (
      detail
        .map((d: any) => d?.msg || JSON.stringify(d))
        .filter(Boolean)
        .join("; ") || "Quiz generation failed"
    );
  }
  return "Quiz generation failed";
};

const isEmptyAiJsonError = (message: string) =>
  /Failed to parse AI response as JSON|Expecting value: line 1 column 1/i.test(
    message,
  );

const callAiQuizGenerate = async (params: {
  contextPayload: Record<string, unknown>;
  numQuestions: number;
  difficulty: string;
  files?: AttachedQuizFile[];
  batchLabel?: string;
}) => {
  const formData = new FormData();
  formData.append("context", JSON.stringify(params.contextPayload));
  formData.append("num_questions", String(params.numQuestions));
  formData.append("difficulty", params.difficulty);
  formData.append("difficulty_level", "EXPERT");

  for (const file of params.files || []) {
    formData.append("file", file.buffer, {
      filename: file.filename,
      contentType: "application/pdf",
    });
  }

  try {
    const aiResponse = await axios.post(
      `${process.env.AI_BASE_URL}/quiz/generate`,
      formData,
      {
        headers: formData.getHeaders(),
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        timeout: AI_REQUEST_TIMEOUT_MS,
      },
    );
    return aiResponse.data;
  } catch (aiErr: any) {
    const message = formatAiErrorDetail(aiErr);
    console.error(
      `AI quiz/generate failed${params.batchLabel ? ` (${params.batchLabel})` : ""}:`,
      message,
      aiErr?.response?.status ? `| status=${aiErr.response.status}` : "",
    );
    throw new Error(message);
  }
};

const generateQuiz = async (payload: any) => {
  const reqStartMs = Date.now();
  const timings: Record<string, unknown> = {
    startedAt: new Date(reqStartMs).toISOString(),
  };
  const { context, num_questions, difficulty, userId, guestId } = payload;

  let parsedContext: any = {};

  if (typeof context === "string") {
    try {
      parsedContext = JSON.parse(context);
    } catch {
      parsedContext = {};
    }
  } else {
    parsedContext = context || {};
  }

  const { industry, management_level, department } = parsedContext;

  if (!industry || !management_level || !department) {
    throw new Error("industry, management_level, department required");
  }

  // Default omitted difficulty to EXPERT
  const resolvedDifficulty = normalizeQuizDifficulty(
    difficulty || MASTERY_DEFAULT_DIFFICULTY,
  );

  // RACI-style profile from the three Mastery Lab inputs
  const raciProfile = {
    industry: String(industry),
    management_level: String(management_level),
    department: String(department),
    // Map triad → RACI accountability lens used in prompts
    accountable_level: String(management_level),
    responsible_function: String(department),
    operating_context: String(industry),
    knowledge_categories: [...MASTERY_KNOWLEDGE_CATEGORIES],
    competency_domains: [...MASTERY_COMPETENCY_DOMAINS],
    max_audit_domain_ratio: MASTERY_MAX_AUDIT_RATIO,
    min_audit_domain_ratio: MASTERY_MIN_AUDIT_RATIO,
    competency_pillars: [
      "fundamentals",
      "implementation",
      "leadership",
      "risk",
      "operations",
      "performance",
      "improvement",
      "auditing",
    ],
  };

  const campaign = getActiveMasteryCampaign();
  const requestedCount = Math.min(Number(num_questions) || 5, AI_MAX_QUESTIONS);

  // Novelty + category catalog can load in parallel; check question bank immediately.
  const tDbStart = Date.now();
  const [priorHashes, allLibraryCategories] = await Promise.all([
    loadPriorQuestionHashes({
      userId: userId || null,
      guestId: guestId || null,
    }),
    prisma.category.findMany({
      where: { isoStandards: { some: { status: "ACTIVE" } } },
      select: { id: true, name: true, slug: true },
      orderBy: { order: "asc" },
    }),
  ]);
  timings.historyLoadMs = Date.now() - tDbStart;

  const tBankStart = Date.now();
  const bankServed = await tryServeFromQuestionBank({
    userId: userId || null,
    guestId: guestId || null,
    industry: String(industry),
    management_level: String(management_level),
    department: String(department),
    count: requestedCount,
    priorHashes,
    campaignId: campaign.campaignId,
    promptVersion: campaign.promptVersion,
  });
  timings.questionBankLookupMs = Date.now() - tBankStart;
  if (bankServed) {
    timings.totalMs = Date.now() - reqStartMs;
    timings.servedFrom = "question_bank";
    console.log("[MasteryQuizTiming]", JSON.stringify(timings));
    return bankServed;
  }

  // Prefer numeric ISO codes for matching (e.g. 22301, 55001).
  // Never treat edition years (1990–2100) as standard numbers — that attached wrong PDFs.
  const isEditionYear = (n: string) => {
    const v = Number(n);
    return Number.isFinite(v) && v >= 1990 && v <= 2100;
  };
  const extractIsoNumber = (std: string): string | null => {
    const labeled = std.match(
      /\biso(?:\/iec|[\s-]*iec)?[\s-]*(\d{4,5})\b/i,
    );
    if (labeled?.[1] && !isEditionYear(labeled[1])) return labeled[1];
    const bare = std.match(/\b(\d{4,5})\b/);
    if (bare?.[1] && !isEditionYear(bare[1])) return bare[1];
    return null;
  };
  const extractEditionYear = (
    title?: string | null,
    version?: string | null,
  ): number => {
    const blob = `${title || ""} ${version || ""}`;
    const years = Array.from(blob.matchAll(/\b(19|20)\d{2}\b/g))
      .map((m) => Number(m[0]))
      .filter((y) => y >= 1990 && y <= 2100);
    return years.length ? Math.max(...years) : 0;
  };
  const extractIsoNumberFromTitle = (title: string): string | null => {
    const labeled = title.match(
      /\biso(?:\/iec|[\s-]*iec)?[\s-]*(\d{4,5})\b/i,
    );
    if (labeled?.[1] && !isEditionYear(labeled[1])) return labeled[1];
    return null;
  };
  const titleOrFilters = (needles: string[]) =>
    needles
      .filter((n) => n && n.length >= 3)
      .map((n) => ({
        title: { contains: n, mode: "insensitive" as const },
      }));

  // Resolve Must-Know & Good-to-Know library categories deterministically first;
  // only call /discovery/iso-suggestions/advanced (with TTL cache) when no Must-Know matches.
  let { mustKnow, goodToKnow } = pickMustKnowGoodToKnowCategories({
    allCategories: allLibraryCategories,
    suggestionMatchedCategoryIds: [],
    industry: String(industry),
    department: String(department),
    mustKnowLimit: 2,
    goodToKnowLimit: 3,
  });

  let normalizedStandards: string[] = [];
  let isoNumbers: string[] = [];
  let matchedDocumentsBySuggest: any[] = [];
  let matchedStandardsBySuggest: any[] = [];

  const getCachedSuggestions = async (): Promise<any[]> => {
    const cacheKey = `${String(industry).toLowerCase()}|${String(management_level).toLowerCase()}|${String(department).toLowerCase()}`;
    const hit = suggestionCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      timings.aiSuggestCacheHit = true;
      return hit.suggestions;
    }
    const tSuggestStart = Date.now();
    const suggestionRes = await axios.post(
      `${process.env.AI_BASE_URL}/discovery/iso-suggestions/advanced`,
      {
        industry,
        management_level,
        department,
        raci_profile: raciProfile,
      },
      {
        timeout: 45_000,
      },
    );
    timings.aiSuggestMs = Date.now() - tSuggestStart;
    const list = suggestionRes?.data?.suggestions || [];
    if (list.length) {
      suggestionCache.set(cacheKey, {
        expiresAt: Date.now() + SUGGESTION_CACHE_TTL_MS,
        suggestions: list,
      });
    }
    return list;
  };

  if (mustKnow.length === 0) {
    timings.aiSuggestUsed = true;
    const suggestions = await getCachedSuggestions();
    if (suggestions.length) {
      normalizedStandards = suggestions.map((s: any) =>
        String(s.standard || "")
          .replace(/\//g, "-")
          .trim()
          .toLowerCase(),
      );
      isoNumbers = Array.from(
        new Set(
          normalizedStandards
            .map((std: string) => extractIsoNumber(std))
            .filter(Boolean) as string[],
        ),
      );
      const matchNeedles = Array.from(
        new Set(
          [
            ...isoNumbers,
            ...isoNumbers.map((n) => `ISO ${n}`),
            ...isoNumbers.map((n) => `ISO/${n}`),
          ]
            .map((s) => String(s || "").trim())
            .filter(Boolean),
        ),
      );
      if (matchNeedles.length) {
        const [docsFound, stdsFound] = await Promise.all([
          prisma.document.findMany({
            where: { status: "ACTIVE", OR: titleOrFilters(matchNeedles) },
            include: { category: { select: { id: true, name: true } } },
            take: 30,
          }),
          prisma.iSOStandard.findMany({
            where: { status: "ACTIVE", OR: titleOrFilters(matchNeedles) },
            include: { category: { select: { id: true, name: true } } },
            take: 40,
          }),
        ]);
        matchedDocumentsBySuggest = docsFound;
        matchedStandardsBySuggest = stdsFound;
        const categoryHitCount = new Map<string, number>();
        for (const s of stdsFound) {
          if (!s.categoryId) continue;
          categoryHitCount.set(
            s.categoryId,
            (categoryHitCount.get(s.categoryId) || 0) + 1,
          );
        }
        const rankedMatchedCategoryIds = Array.from(
          categoryHitCount.keys(),
        ).sort(
          (a, b) =>
            (categoryHitCount.get(b) || 0) - (categoryHitCount.get(a) || 0),
        );
        ({ mustKnow, goodToKnow } = pickMustKnowGoodToKnowCategories({
          allCategories: allLibraryCategories,
          suggestionMatchedCategoryIds: rankedMatchedCategoryIds,
          industry: String(industry),
          department: String(department),
          mustKnowLimit: 2,
          goodToKnowLimit: 3,
        }));
      }
    }
  } else {
    timings.aiSuggestMs = 0;
    timings.aiSuggestSkipped = true;
  }

  type SourceFile = {
    title: string;
    fileUrl: string;
    version?: string | null;
    categoryId?: string | null;
    categoryName?: string | null;
  };
  const toSource = (row: {
    title: string;
    fileUrl: string | null;
    version?: string | null;
    categoryId?: string | null;
    categoryName?: string | null;
  }): SourceFile | null => {
    if (!isUsableFileUrl(row.fileUrl)) return null;
    return {
      title: row.title,
      fileUrl: String(row.fileUrl),
      version: row.version ?? null,
      categoryId: row.categoryId ?? null,
      categoryName: row.categoryName ?? null,
    };
  };

  const scoreSourceTitle = (
    title: string,
    version?: string | null,
  ): number => {
    const t = title.toLowerCase();
    let score = 0;
    let matchedSuggestion = false;
    for (const n of isoNumbers) {
      if (t.includes(n)) {
        score += 10;
        matchedSuggestion = true;
      }
      if (new RegExp(`iso[^\\d]{0,8}${n}\\b`, "i").test(t)) {
        score += 8;
        matchedSuggestion = true;
      }
    }
    if (matchedSuggestion) score += 100;
    if (/\brequirements\b/i.test(t) && !/\bcertification of\b/i.test(t)) {
      score += 12;
    }
    if (/\bcertification of\b|\bbodies providing\b/i.test(t)) score -= 20;
    const editionYear = extractEditionYear(title, version);
    if (editionYear >= 1990) score += editionYear - 1990;
    return score;
  };

  const mustKnowCategoryIds = mustKnow.map((c) => c.id);
  const goodToKnowCategoryIds = goodToKnow.map((c) => c.id);
  const portfolioCategoryIds = Array.from(
    new Set([...mustKnowCategoryIds, ...goodToKnowCategoryIds]),
  );

  let categoryExpanded: Array<{
    title: string;
    fileUrl: string | null;
    categoryId: string | null;
    category?: { id: string; name: string } | null;
  }> = [];
  let documents: any[] = matchedDocumentsBySuggest;
  const standards: any[] = matchedStandardsBySuggest;

  if (portfolioCategoryIds.length) {
    const [catStds, catDocs] = await Promise.all([
      prisma.iSOStandard.findMany({
        where: {
          status: "ACTIVE",
          categoryId: { in: portfolioCategoryIds },
        },
        include: { category: { select: { id: true, name: true } } },
        orderBy: { updatedAt: "desc" },
        take: 200,
      }),
      documents.length
        ? Promise.resolve(documents)
        : prisma.document.findMany({
            where: {
              status: "ACTIVE",
              categoryId: { in: portfolioCategoryIds },
            },
            include: { category: { select: { id: true, name: true } } },
            take: 30,
          }),
    ]);
    categoryExpanded = catStds;
    documents = catDocs;
  }

  console.log(
    "[MasteryQuiz] Must-know category IDs:",
    mustKnowCategoryIds,
    "| Good-to-know category IDs:",
    goodToKnowCategoryIds,
  );
  console.log(
    "[MasteryQuiz] Full category catalogs loaded:",
    categoryExpanded.map(
      (s) => `${s.title} [${(s as any).category?.name || "n/a"}]`,
    ),
  );

  // Merge candidates, then keep the newest edition per ISO number
  const candidateRows: SourceFile[] = [];
  const seenTitles = new Set<string>();
  for (const row of [
    ...standards.map((s) => ({
      title: s.title,
      fileUrl: s.fileUrl,
      version: extractEditionYear(s.title) || null,
      categoryId: s.categoryId,
      categoryName: (s as any).category?.name || null,
    })),
    ...categoryExpanded.map((s) => ({
      title: s.title,
      fileUrl: s.fileUrl,
      version: extractEditionYear(s.title) || null,
      categoryId: s.categoryId,
      categoryName: (s as any).category?.name || null,
    })),
    ...documents.map((d) => ({
      title: d.title,
      fileUrl: d.fileUrl,
      version: d.version,
      categoryId: d.categoryId,
      categoryName: (d as any).category?.name || null,
    })),
  ]) {
    const src = toSource({
      ...row,
      version: row.version != null ? String(row.version) : null,
    });
    if (!src) continue;
    const key = src.title.toLowerCase();
    if (seenTitles.has(key)) continue;
    seenTitles.add(key);
    candidateRows.push(src);
  }

  // Per ISO number, keep only the highest edition year (prevents 14001:2015 beating 2026)
  const bestByIso = new Map<string, SourceFile>();
  const unkeyed: SourceFile[] = [];
  for (const src of candidateRows) {
    const isoNo = extractIsoNumberFromTitle(src.title);
    if (!isoNo) {
      unkeyed.push(src);
      continue;
    }
    const year = extractEditionYear(src.title, src.version);
    const prev = bestByIso.get(isoNo);
    if (!prev) {
      bestByIso.set(isoNo, src);
      continue;
    }
    const prevYear = extractEditionYear(prev.title, prev.version);
    if (year > prevYear) {
      bestByIso.set(isoNo, src);
      continue;
    }
    // Same year: prefer normative "Requirements" over guides/SME digests
    if (year === prevYear) {
      const prefer =
        (/\brequirements\b/i.test(src.title) ? 2 : 0) -
        (/\brequirements\b/i.test(prev.title) ? 2 : 0) +
        (/\bpractical guide|for smes|small organizations\b/i.test(prev.title)
          ? 1
          : 0) -
        (/\bpractical guide|for smes|small organizations\b/i.test(src.title)
          ? 1
          : 0);
      if (prefer > 0) bestByIso.set(isoNo, src);
    }
  }

  const newestCatalog: SourceFile[] = [
    ...Array.from(bestByIso.values()),
    ...unkeyed,
  ];

  // Build category → standards catalog (website parity) using newest editions only
  const categoryStandardCatalog: Record<string, string[]> = {};
  const categoryIdToName = new Map<string, string>();
  for (const src of newestCatalog) {
    const catName =
      String(src.categoryName || "").trim() ||
      (src.categoryId ? `category:${src.categoryId}` : "");
    if (!catName) continue;
    if (src.categoryId) categoryIdToName.set(src.categoryId, catName);
    if (!categoryStandardCatalog[catName]) categoryStandardCatalog[catName] = [];
    categoryStandardCatalog[catName].push(src.title);
  }
  for (const key of Object.keys(categoryStandardCatalog)) {
    categoryStandardCatalog[key] = Array.from(
      new Set(categoryStandardCatalog[key]),
    ).sort();
  }

  const mustKnowCategoryNames = mustKnowCategoryIds
    .map((id) => categoryIdToName.get(id))
    .filter(Boolean) as string[];
  const goodToKnowCategoryNames = goodToKnowCategoryIds
    .map((id) => categoryIdToName.get(id))
    .filter(Boolean) as string[];

  // PDF attach pool: round-robin MANY standards inside each Must Know category first
  // (client: ISMS category → 27000/27001/27002/… not only 27001)
  const SELECT_POOL_SIZE = Math.max(AI_MAX_ATTACHED_FILES * 4, 12);
  const selectedFiles: SourceFile[] = [];
  const usedIso = new Set<string>();
  const pushUnique = (src: SourceFile) => {
    const isoNo = extractIsoNumberFromTitle(src.title) || src.title;
    if (usedIso.has(isoNo)) return false;
    selectedFiles.push(src);
    usedIso.add(isoNo);
    return true;
  };

  const byCategoryId = new Map<string, SourceFile[]>();
  for (const src of newestCatalog) {
    const id = String(src.categoryId || "").trim();
    if (!id) continue;
    if (!byCategoryId.has(id)) byCategoryId.set(id, []);
    byCategoryId.get(id)!.push(src);
  }
  // Within a family, prefer requirements texts but keep ISO numbers sorted so
  // round-robin walks 27000→27001→27002… instead of always starting at the flagship.
  for (const [, list] of byCategoryId) {
    list.sort((a, b) => {
      const na = extractIsoNumberFromTitle(a.title) || a.title;
      const nb = extractIsoNumberFromTitle(b.title) || b.title;
      if (na !== nb) return String(na).localeCompare(String(nb), undefined, { numeric: true });
      return (
        scoreSourceTitle(b.title, b.version) - scoreSourceTitle(a.title, a.version)
      );
    });
  }

  // Round-robin across must-know categories, taking multiple standards per family
  let madeProgress = true;
  while (selectedFiles.length < AI_MAX_ATTACHED_FILES && madeProgress) {
    madeProgress = false;
    for (const catId of mustKnowCategoryIds) {
      if (selectedFiles.length >= AI_MAX_ATTACHED_FILES) break;
      const list = byCategoryId.get(catId) || [];
      const next = list.find((s) => {
        const n = extractIsoNumberFromTitle(s.title) || s.title;
        return !usedIso.has(n);
      });
      if (next && pushUnique(next)) madeProgress = true;
    }
  }
  // Then round-robin good-to-know families
  madeProgress = true;
  while (selectedFiles.length < AI_MAX_ATTACHED_FILES && madeProgress) {
    madeProgress = false;
    for (const catId of goodToKnowCategoryIds) {
      if (selectedFiles.length >= AI_MAX_ATTACHED_FILES) break;
      const list = byCategoryId.get(catId) || [];
      const next = list.find((s) => {
        const n = extractIsoNumberFromTitle(s.title) || s.title;
        return !usedIso.has(n);
      });
      if (next && pushUnique(next)) madeProgress = true;
    }
  }
  // Download-fallback pool: remaining newest catalog standards
  for (const src of newestCatalog.sort(
    (a, b) =>
      scoreSourceTitle(b.title, b.version) -
      scoreSourceTitle(a.title, a.version),
  )) {
    if (selectedFiles.length >= SELECT_POOL_SIZE) break;
    pushUnique(src);
  }

  console.log(
    "[MasteryQuiz] Category-family newest-edition attach pool:",
    selectedFiles.map(
      (f) =>
        `${f.title} [${f.categoryName || "n/a"}] (year=${extractEditionYear(f.title, f.version) || "n/a"})`,
    ),
  );
  console.log(
    "[MasteryQuiz] Category standard catalogs:",
    JSON.stringify(categoryStandardCatalog),
  );

  // Soft fallback: relevant ACTIVE ISO standards when portfolio is empty
  if (!selectedFiles.length) {
    console.warn(
      "[MasteryQuiz] No category portfolio match; falling back to ACTIVE ISO-titled standards library PDFs.",
    );
    const fallbackStandards = await prisma.iSOStandard.findMany({
      where: {
        status: "ACTIVE",
        OR: [
          { title: { contains: "ISO ", mode: "insensitive" } },
          { title: { contains: "ISO/", mode: "insensitive" } },
        ],
      },
      include: { category: { select: { id: true, name: true } } },
      orderBy: { updatedAt: "desc" },
      take: 20,
    });
    for (const s of fallbackStandards) {
      const src = toSource({
        title: s.title,
        fileUrl: s.fileUrl,
        version: null,
        categoryId: s.categoryId,
        categoryName: (s as any).category?.name || null,
      });
      if (!src) continue;
      selectedFiles.push(src);
      if (selectedFiles.length >= SELECT_POOL_SIZE) break;
    }
  }

  console.log(
    "Selected Files:",
    selectedFiles.map((f) => f.title),
  );

  if (!selectedFiles.length) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      "No usable ISO source PDFs found in the Standards/Documents library. Cannot generate clause-grounded questions without source material.",
    );
  }

  const roleFocus = resolveRoleFocus(String(management_level));
  timings.dbMatchAndCatalogMs = Date.now() - tDbStart;

  const mustKnowSources = selectedFiles.filter((f) =>
    mustKnowCategoryIds.includes(String(f.categoryId || "")),
  );
  const goodToKnowSources = selectedFiles.filter((f) =>
    goodToKnowCategoryIds.includes(String(f.categoryId || "")),
  );
  const isoStandardCategories = Array.from(
    new Set(
      [
        ...mustKnowCategoryNames,
        ...goodToKnowCategoryNames,
        ...selectedFiles.map((f) => String(f.categoryName || "").trim()),
      ].filter(Boolean),
    ),
  );
  if (!normalizedStandards.length) {
    normalizedStandards = selectedFiles
      .slice(0, 8)
      .map((f) => f.title.toLowerCase());
    isoNumbers = Array.from(
      new Set(
        selectedFiles
          .map((f) => extractIsoNumberFromTitle(f.title))
          .filter(Boolean) as string[],
      ),
    );
  }
  const mustKnowCount = Math.max(1, Math.round(requestedCount * (2 / 3)));
  const goodToKnowCount = Math.max(0, requestedCount - mustKnowCount);
  const ragHint = {
    must_know_weight: 0.67,
    good_to_know_weight: 0.33,
    must_know_question_target: mustKnowCount,
    good_to_know_question_target: goodToKnowCount,
    must_know_categories: mustKnowCategoryNames,
    good_to_know_categories: goodToKnowCategoryNames,
    must_know_standards: mustKnowSources.map((f) => f.title),
    good_to_know_standards: goodToKnowSources.map((f) => f.title),
    category_standard_catalog: categoryStandardCatalog,
    iso_standard_categories: isoStandardCategories,
  };

  const tPromptStart = Date.now();

  const catalogIsoNumbers = Array.from(
    new Set(
      Object.values(categoryStandardCatalog)
        .flat()
        .map((t) => extractIsoNumberFromTitle(String(t)))
        .filter(Boolean) as string[],
    ),
  ).sort();
  const standardsCoveragePlan = catalogIsoNumbers.length
    ? `Rotate cited standards across: ${catalogIsoNumbers.map((n) => `ISO ${n}`).join(", ")} (cap any single ISO at ~1/6).`
    : "Rotate cited standards across every title in category_standard_catalog.";
  const contextPayload: Record<string, unknown> = {
    ...parsedContext,
    campaign_id: campaign.campaignId,
    prompt_version: campaign.promptVersion,
    exam_mode: "knowledge_based",
    exam_level: String(management_level),
    role_focus: roleFocus,
    must_know_categories: mustKnowCategoryNames,
    good_to_know_categories: goodToKnowCategoryNames,
    iso_standard_categories: isoStandardCategories,
    category_standard_catalog: categoryStandardCatalog,
    catalog_iso_numbers: catalogIsoNumbers,
    knowledge_categories: [...MASTERY_KNOWLEDGE_CATEGORIES],
    competency_domains: [...MASTERY_COMPETENCY_DOMAINS],
    max_audit_domain_ratio: MASTERY_MAX_AUDIT_RATIO,
    min_audit_domain_ratio: MASTERY_MIN_AUDIT_RATIO,
    source_documents: selectedFiles.slice(0, AI_MAX_ATTACHED_FILES).map((f) => ({
      title: f.title,
      version: f.version || null,
      category: f.categoryName || null,
    })),
    avoid_question_hashes: Array.from(priorHashes).slice(0, 30),
    difficulty_level: "EXPERT",
    difficulty_instructions: [
      EXPERT_DIFFICULTY_INSTRUCTIONS,
      roleFocus,
      `Industry: ${industry}. Target ~${mustKnowCount} from Must Know (${mustKnowCategoryNames.join(", ") || "catalog"}) and ~${goodToKnowCount} from Good to Know (${goodToKnowCategoryNames.join(", ") || "supporting"}).`,
      standardsCoveragePlan,
    ].join(" "),
  };
  timings.promptBuildMs = Date.now() - tPromptStart;
  timings.pdfDownloadMs = 0;
  timings.attachedPdfBytes = 0;

  // Plan parallel batches so LLM output tokens decode concurrently (~25-35s vs ~128s sequential).
  const batchCount =
    requestedCount <= 12
      ? 1
      : requestedCount <= 22
        ? 2
        : AI_PARALLEL_BATCH_COUNT_LARGE;
  const totalOverRequest = Math.max(
    requestedCount,
    Math.ceil(requestedCount * 1.34),
  );
  const perBatchSize = Math.min(
    AI_SAFE_BATCH_SIZE,
    Math.ceil(totalOverRequest / batchCount),
  );
  const batchSpecs = Array.from({ length: batchCount }, (_, i) => {
    const batchNumber = i + 1;
    const chunkSize = Math.max(
      1,
      Math.ceil(catalogIsoNumbers.length / batchCount),
    );
    const focusStart =
      catalogIsoNumbers.length > 0
        ? (i * chunkSize) % catalogIsoNumbers.length
        : 0;
    let batchFocusIso =
      catalogIsoNumbers.length <= 3
        ? catalogIsoNumbers
        : catalogIsoNumbers.slice(focusStart, focusStart + chunkSize);
    if (!batchFocusIso.length && catalogIsoNumbers.length) {
      batchFocusIso = catalogIsoNumbers.slice(0, chunkSize);
    }
    const batchFocusInstruction = batchFocusIso.length
      ? `Batch ${batchNumber}/${batchCount}: focus evenly on ${batchFocusIso.map((n) => `ISO ${n}`).join(", ")} (latest editions in catalog only).`
      : standardsCoveragePlan;
    return {
      batchIndex: batchNumber,
      batchSize: perBatchSize,
      batchFocusIso,
      batchFocusInstruction,
    };
  });

  const tAiTotalStart = Date.now();
  const runBatch = async (spec: (typeof batchSpecs)[0]) => {
    const tBatchStart = Date.now();
    let retries = 0;
    const batchLabel = `batch ${spec.batchIndex}/${batchCount}, n=${spec.batchSize}`;
    const makeCtx = (retry = false) => ({
      ...contextPayload,
      batch_index: spec.batchIndex,
      batch_focus_iso_numbers: spec.batchFocusIso,
      ...(retry ? { retry: true } : {}),
      difficulty_instructions: `${contextPayload.difficulty_instructions} ${spec.batchFocusInstruction}`,
      timestamp: Date.now(),
    });
    let batchData: any;
    try {
      batchData = await callAiQuizGenerate({
        contextPayload: makeCtx(false),
        numQuestions: spec.batchSize,
        difficulty: resolvedDifficulty,
        batchLabel,
      });
    } catch (batchErr: any) {
      const msg = String(batchErr?.message || batchErr);
      const isTransient = /socket hang up|ECONNRESET|ETIMEDOUT|ECONNABORTED/i.test(msg);
      if (isEmptyAiJsonError(msg) && spec.batchSize > 5) {
        retries += 1;
        const retrySize = Math.min(5, spec.batchSize);
        console.warn(
          `[MasteryQuiz] Empty AI JSON on ${batchLabel}; retrying with n=${retrySize}`,
        );
        batchData = await callAiQuizGenerate({
          contextPayload: makeCtx(true),
          numQuestions: retrySize,
          difficulty: resolvedDifficulty,
          batchLabel: `${batchLabel} retry`,
        });
      } else if (isTransient) {
        retries += 1;
        console.warn(
          `[MasteryQuiz] Transient network error on ${batchLabel} (${msg}); retrying once`,
        );
        batchData = await callAiQuizGenerate({
          contextPayload: makeCtx(true),
          numQuestions: spec.batchSize,
          difficulty: resolvedDifficulty,
          batchLabel: `${batchLabel} net-retry`,
        });
      } else {
        throw batchErr;
      }
    }
    const questions = Array.isArray(batchData?.questions)
      ? batchData.questions
      : [];
    return {
      batchIndex: spec.batchIndex,
      requested: spec.batchSize,
      retries,
      ms: Date.now() - tBatchStart,
      returned: questions.length,
      batchData,
      questions,
    };
  };

  const settled = await Promise.allSettled(batchSpecs.map(runBatch));
  const aiBatches: Array<{
    batchIndex: number;
    requested: number;
    retries: number;
    ms: number;
    returned: number;
    error?: string;
  }> = [];
  const rawQuestions: any[] = [];
  let lastAiPayload: any = {};

  settled.forEach((res, idx) => {
    const spec = batchSpecs[idx];
    if (res.status === "fulfilled") {
      lastAiPayload = res.value.batchData || lastAiPayload;
      rawQuestions.push(...res.value.questions);
      aiBatches.push({
        batchIndex: res.value.batchIndex,
        requested: res.value.requested,
        retries: res.value.retries,
        ms: res.value.ms,
        returned: res.value.returned,
      });
    } else {
      const errMsg = String(res.reason?.message || res.reason || "Batch failed");
      aiBatches.push({
        batchIndex: spec.batchIndex,
        requested: spec.batchSize,
        retries: 0,
        ms: Date.now() - tAiTotalStart,
        returned: 0,
        error: errMsg,
      });
    }
  });

  if (!rawQuestions.length) {
    const firstErr = aiBatches.find((b) => b.error)?.error;
    throw new Error(firstErr || "Quiz generation failed across all batches");
  }

  const batchIndex = batchCount;
  timings.aiGenerationTotalMs = Date.now() - tAiTotalStart;
  timings.aiBatches = aiBatches;
  const tPostStart = Date.now();

  // Newest library edition year per ISO number (reject/repair outdated citations)
  const newestYearByIso = new Map<string, number>();
  for (const src of newestCatalog) {
    const n = extractIsoNumberFromTitle(src.title);
    if (!n) continue;
    const y = extractEditionYear(src.title, src.version);
    if (!y) continue;
    const prev = newestYearByIso.get(n) || 0;
    if (y > prev) newestYearByIso.set(n, y);
  }

    // Stamp exam_level, knowledge categories, and backfill standard codes
  const stamped = rawQuestions.map((q: any, idx: number) => {
    let primary =
      normalizeKnowledgeCategory(
        q?.primary_knowledge_category || q?.knowledge_category || q?.pillar,
      ) || "";
    if (!primary) {
      primary = inferKnowledgeCategoryFromContent(
        q?.question,
        q?.explanation,
        idx,
      );
    }
    const secondaryRaw = Array.isArray(q?.secondary_knowledge_categories)
      ? q.secondary_knowledge_categories
      : [];
    const secondary = secondaryRaw
      .map((c: string) => normalizeKnowledgeCategory(c))
      .filter(Boolean);
    const competencyDomain = resolveCompetencyDomain({
      question: String(q?.question || ""),
      explanation: String(q?.explanation || ""),
      options: q?.options,
      aiDomain: q?.competency_domain || normalizeCompetencyDomain(q?.competency_domain),
    });
    const base = {
      ...q,
      exam_level: q?.exam_level || String(management_level),
      difficulty: q?.difficulty || "expert",
      primary_knowledge_category: primary,
      knowledge_category: primary,
      secondary_knowledge_categories: secondary,
      competency_domain: competencyDomain,
      pillar: primary || String(q?.pillar || "").trim(),
      question_type: String(q?.question_type || "knowledge").trim() || "knowledge",
    };
    const blob = `${base.question || ""}\n${base.explanation || ""}`;
    if (!String(base.standard || "").trim()) {
      for (const n of isoNumbers) {
        if (new RegExp(`\\b${n}\\b`).test(blob)) {
          base.standard = `ISO ${n}`;
          break;
        }
      }
    }
    // Force latest library edition (e.g. rewrite 14001:2015 → 14001:2026)
    const stdBlob = `${base.standard || ""} ${base.version || ""} ${base.question || ""}`;
    const citedIso =
      extractIsoNumberFromTitle(stdBlob) ||
      (String(base.standard || "").match(/\b(\d{4,5})\b/) || [])[1] ||
      null;
    if (citedIso && newestYearByIso.has(citedIso)) {
      const latest = newestYearByIso.get(citedIso)!;
      const citedYear = extractEditionYear(stdBlob, base.version);
      if (!citedYear || citedYear < latest) {
        base.version = String(latest);
        base.standard = String(base.standard || `ISO ${citedIso}`)
          .replace(/:\d{4}\b/, `:${latest}`)
          .replace(
            new RegExp(`(ISO(?:\\/IEC)?[\\s-]*${citedIso})(?!:)`, "i"),
            `$1:${latest}`,
          );
        if (!/:\d{4}\b/.test(String(base.standard))) {
          base.standard = `ISO ${citedIso}:${latest}`;
        }
        base.question = String(base.question || "").replace(
          new RegExp(
            `(ISO(?:\\/IEC)?[\\s-]*${citedIso})(?::\\d{4})?`,
            "ig",
          ),
          `$1:${latest}`,
        );
      }
    }
    // Backfill library ISO standards category from attached sources / catalogs
    if (!String(base.iso_standard_category || "").trim()) {
      const catBlob = `${base.standard || ""} ${blob}`;
      for (const src of selectedFiles) {
        const n = extractIsoNumberFromTitle(src.title);
        if (n && new RegExp(`\\b${n}\\b`).test(catBlob) && src.categoryName) {
          base.iso_standard_category = src.categoryName;
          break;
        }
      }
      if (!base.iso_standard_category && mustKnowCategoryNames[0]) {
        base.iso_standard_category = mustKnowCategoryNames[0];
      } else if (!base.iso_standard_category && selectedFiles[0]?.categoryName) {
        base.iso_standard_category = selectedFiles[0].categoryName;
      }
    }
    return base;
  });

  const { accepted, rejected } = filterValidatedMasteryQuestions(
    stamped,
    () => randomUUID(),
  );

  if (rejected.length) {
    console.warn(
      `[MasteryQuiz] Rejected ${rejected.length}/${rawQuestions.length} questions:`,
      rejected.map((r) => `#${r.index}: ${r.reason}`).join("; "),
    );
  }

  // Drop stems already served to this learner (novelty guarantee)
  const novelAccepted = accepted.filter((q) => {
    const hash = hashQuestionStem(q.question);
    return !priorHashes.has(hash);
  });

  const minAccepted = minimumAcceptedQuestions(requestedCount);
  const pool = novelAccepted.length >= minAccepted ? novelAccepted : accepted;
  if (pool.length < minAccepted) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `Quiz generation produced only ${pool.length} valid clause-specific expert questions (minimum ${minAccepted} of ${requestedCount} requested). Please retry.`,
    );
  }

  // Knowledge-first publish set: cap situational + audit domains; diversify categories
  const publishTarget = Math.max(requestedCount, minAccepted);
  const auditorFocused = isAuditorFocusedProfile(management_level, department);
  const auditRatio = auditorFocused
    ? Math.max(MASTERY_MAX_AUDIT_RATIO, 0.45)
    : MASTERY_MAX_AUDIT_RATIO;
  const minAuditRatio = auditorFocused ? 0.25 : MASTERY_MIN_AUDIT_RATIO;
  const publishSet = selectKnowledgePublishSet(pool, publishTarget, {
    maxAuditRatio: auditRatio,
    minAuditRatio,
  });
  if (publishSet.length < minAccepted) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `Quiz generation produced only ${publishSet.length} publishable knowledge questions after clause/category filters (minimum ${minAccepted} of ${requestedCount} requested). Please retry.`,
    );
  }
  // Deterministic post-generation option shuffle — do not trust AI letter positions
  const shuffledPublish = shuffleMasteryExamOptions(publishSet);
  const publishIds = new Set(shuffledPublish.map((q) => q.id));
  const bankExtras = pool.filter((q) => !publishIds.has(q.id));

  const trustedQuestions: TrustedExamQuestion[] = shuffledPublish.map((q) => ({
    id: q.id,
    question: q.question,
    options: q.options,
    answer: q.answer,
    explanation: q.explanation,
    standard: q.standard,
    version: q.version,
    clause: q.clause,
    subclause: q.subclause,
    exam_level: q.exam_level || String(management_level),
    pillar: q.pillar,
    knowledge_category: q.knowledge_category || q.primary_knowledge_category,
    primary_knowledge_category: q.primary_knowledge_category,
    secondary_knowledge_categories: q.secondary_knowledge_categories,
    competency_domain: (q as any).competency_domain || "",
    iso_standard_category: (q as any).iso_standard_category,
    question_type: q.question_type,
    source_document: q.source_document,
    difficulty: q.difficulty || "expert",
    qualityScore: q.qualityScore,
  }));

  const metadata = {
    industry,
    management_level,
    department,
    exam_level: String(management_level),
    role_focus: roleFocus,
    campaignId: campaign.campaignId,
    promptVersion: campaign.promptVersion,
    examMode: "knowledge_based",
    competencyDomains: [...MASTERY_COMPETENCY_DOMAINS],
    maxAuditDomainRatio: auditRatio,
    minAuditDomainRatio: minAuditRatio,
    suggestedStandards: normalizedStandards,
    mustKnowCategories: mustKnowCategoryNames,
    goodToKnowCategories: goodToKnowCategoryNames,
    isoStandardCategories: isoStandardCategories,
    categoryStandardCatalog: categoryStandardCatalog,
    sourceDocuments: selectedFiles.slice(0, AI_MAX_ATTACHED_FILES).map((f) => f.title),
    difficulty: resolvedDifficulty,
    difficulty_level: "EXPERT",
    knowledge_categories_framework: [...MASTERY_KNOWLEDGE_CATEGORIES],
    prior_hashes_considered: priorHashes.size,
    rag_retrieval: ragHint,
    validation: {
      accepted: accepted.length,
      novel: novelAccepted.length,
      published: publishSet.length,
      rejected: rejected.length,
      minAccepted,
      requested: requestedCount,
      generated: rawQuestions.length,
      batches: batchIndex,
      avgQualityScore:
        publishSet.length > 0
          ? Math.round(
              publishSet.reduce((s, q) => s + (q.qualityScore || 0), 0) /
                publishSet.length,
            )
          : 0,
    },
  };

  // Persist trusted answer key server-side (Phase 3.1)
  let examSessionId: string | null = null;
  if (trustedQuestions.length > 0) {
    examSessionId = await persistMasteryExamSession({
      userId: userId || null,
      guestId: guestId || null,
      questions: trustedQuestions,
      metadata,
    });
  }

  // Return questions with stable ids; clients may still see correct_answer for UX
  // but submit scoring ignores client-supplied keys and uses MasteryExamSession.
  const clientQuestions = trustedQuestions.map((q, idx) => {
    const raw = shuffledPublish[idx];
    const optionsRecord = Object.fromEntries(
      q.options.map((o) => [o.label, o.text]),
    );
    return {
      id: q.id,
      question: q.question,
      options: optionsRecord,
      correct_answer: q.answer,
      explanation: raw?.explanation || "",
      standard: raw?.standard || "",
      version: raw?.version || "",
      clause: raw?.clause || "",
      subclause: raw?.subclause || "",
      exam_level: raw?.exam_level || String(management_level),
      pillar: raw?.pillar || "",
      knowledge_category:
        raw?.knowledge_category || raw?.primary_knowledge_category || "",
      primary_knowledge_category: raw?.primary_knowledge_category || "",
      secondary_knowledge_categories: raw?.secondary_knowledge_categories || [],
      competency_domain: (raw as any)?.competency_domain || "",
      iso_standard_category: raw?.iso_standard_category || "",
      question_type: raw?.question_type || "knowledge",
      source_document: raw?.source_document || "",
      difficulty: raw?.difficulty || "expert",
      qualityScore: raw?.qualityScore,
      campaign_id: campaign.campaignId,
    };
  });

  // Record history + stash unused validated items for active campaign only
  void recordQuestionHistory({
    userId: userId || null,
    guestId: guestId || null,
    questions: shuffledPublish.map((q) => q.question),
    industry: String(industry),
  }).catch((e) =>
    console.warn("[MasteryQuiz] history write failed:", e?.message || e),
  );
  if (bankExtras.length) {
    void stashQuestionBank({
      userId: userId || null,
      guestId: guestId || null,
      industry: String(industry),
      management_level: String(management_level),
      department: String(department),
      campaignId: campaign.campaignId,
      promptVersion: campaign.promptVersion,
      questions: shuffleMasteryExamOptions(bankExtras),
    }).catch((e) =>
      console.warn("[MasteryQuiz] bank stash failed:", e?.message || e),
    );
  }

  const categoryFamilyTitle = buildCategoryFamilyExamTitle({
    mustKnowNames: mustKnowCategoryNames,
    goodToKnowNames: goodToKnowCategoryNames,
    industry: String(industry),
    department: String(department),
    managementLevel: String(management_level),
  });
  const aiTitle = String(
    lastAiPayload?.quiz_title || lastAiPayload?.title || "",
  ).trim();
  const quizTitle =
    batchCount > 1 || !aiTitle || isSingleStandardExamTitle(aiTitle)
      ? categoryFamilyTitle
      : aiTitle;

  timings.postProcessAndPersistMs = Date.now() - tPostStart;
  timings.totalMs = Date.now() - reqStartMs;
  timings.requestedCount = requestedCount;
  timings.generatedCount = rawQuestions.length;
  timings.publishedCount = clientQuestions.length;
  timings.servedFrom = "live_generate";
  console.log("[MasteryQuizTiming]", JSON.stringify(timings));

  return {
    ...lastAiPayload,
    quiz_title: quizTitle,
    title: quizTitle,
    examSessionId,
    questions: clientQuestions,
    metadata: {
      ...metadata,
      quiz_title: quizTitle,
      mustKnowCategories: mustKnowCategoryNames,
      goodToKnowCategories: goodToKnowCategoryNames,
      timings,
    },
    validation: metadata.validation,
    served_from: "live_generate",
  };
};

export const QuizService = {
  generateQuizAndSave,
  generateQuiz,
};
