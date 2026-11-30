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
  "Generate professionally challenging ISO COMPETENCY examination questions grounded in the attached authorized ISO source documents AND the ISOBrain library category catalogs provided in context.",
  "PURPOSE: Assess comprehensive knowledge, understanding, and practical competency of the selected standards — NOT primarily auditing skill.",
  "FORMAT MIX: Combine (1) direct knowledge/interpretative probes citing the standard + clause and (2) short applied professional scenarios (implementation, risk, operations, leadership, performance, improvement). Avoid long crisis vignettes.",
  "Preferred knowledge stem form when not using a short scenario: \"Under ISO <number>:<year> clause <x.y[.z], …\" or \"According to ISO … clause …\".",
  "Applied scenarios MUST still name the standard + clause and ask what a competent professional should do to meet the requirement — NOT \"which audit conclusion is most appropriate\" as the default pattern.",
  "DO NOT open with long crisis stories. Ban stems answerable by common sense, generic management knowledge, or elimination of obviously wrong options.",
  "Ban obvious definitions-for-beginners, benefits lists, acronym expansions, and textbook recall that does not require clause-level knowledge.",
  "CLAUSE SPECIFICITY (HARD mandatory): Every question MUST include structured fields standard, version, clause (and subclause when applicable). Inventing clause numbers is forbidden.",
  "EDITION / VERSION (HARD mandatory): Cite ONLY the latest edition/year listed in the library category catalog or attached PDF titles (e.g. ISO 14001:2026 — NEVER cite withdrawn/outdated years such as ISO 14001:2015 when 2026 is in the catalog). AI training knowledge is outdated — the ISOBrain library is the source of truth.",
  "MUST KNOW / GOOD TO KNOW = CATEGORY FAMILIES (HARD mandatory): Context provides must_know_categories and good_to_know_categories. Each is a full ISOBrain library category (e.g. Environmental Management Systems + Occupational Health & Safety for EHS), NOT a single ISO number.",
  "Example (Construction / Entry / EHS): Must Know = Environment + OH&S families (14001, 14004, 45001, 45002, 45003, 45004… — ALL library children). Good to Know = supporting families such as Quality (9001), Auditing (19011), Risk (31000). NEVER examine only ISO 14001 + ISO 45001.",
  "Within each category, treat the WHOLE category catalog as the question bank — exactly as listed on isobrain.ai/library. Do NOT fixate on one flagship standard (never only 27001, only 9001, or only 14001+45001).",
  "DISTRIBUTION: about 2/3 of questions from Must Know category families; about 1/3 from Good to Know / supporting category families. Across the set, cover multiple distinct ISO numbers inside each category so learners discover standards they may not know.",
  "FOUNDATIONAL + OPERATIONAL INTERPLAY: Where a category includes both vocabulary/fundamentals and requirements/guidance (e.g. ISO 9000 with ISO 9001/9004, or ISO/IEC 27000 with 27001/27002), craft some items that test relationships across those standards in the same family.",
  "Each question MUST still cite one specific standard+clause for the correct answer, but the full exam must span multiple standards from the category catalogs.",
  "CLAUSE-IN-OPTIONS (HARD when testing clause identity): When the stem asks which clause / requirement applies, EVERY option MUST name a concrete clause id (e.g. \"ISO 45001:2018 clause 7.2 — Competence\" vs \"clause 7.3 — Awareness\"). Do not hide the clause number only in metadata while options stay generic management advice.",
  "LIBRARY-ONLY EDITIONS (HARD): Cite ONLY standards and edition years present in category_standard_catalog / attached PDFs. Never invent withdrawn years from AI training data (e.g. never ISO 14001:2015 when the library lists ISO 14001:2026).",
  "QUIZ TITLE: Must describe a multi-standard / Must-Know+Good-to-Know category-family competency examination for the learner context — never name only one or two ISO numbers as if the whole exam is only about those, and never label Beginner/easy.",
  "iso_standard_category (HARD mandatory): set to the library/family category name of the cited standard (e.g. Occupational Health & Safety, Environmental Management Systems) — not only the ISO number.",
  "KNOWLEDGE CATEGORY (HARD mandatory): Every question MUST set primary_knowledge_category to exactly one slug from the 14-category framework. Diversify across the exam — do not reuse only 1–2 categories.",
  `COMPETENCY DOMAIN (HARD mandatory): Every question MUST set competency_domain to exactly one slug from the competency domain list based on requirement meaning and scenario intent — never from clause number alone. Diversify domains; include ~${Math.round(MASTERY_MIN_AUDIT_RATIO * 100)}–${Math.round(MASTERY_MAX_AUDIT_RATIO * 100)}% auditing when applicable; deliberately include performance, planning, and improvement items.`,
  "Prefer: precise knowledge; clause interpretation; implementation decisions; risk-based thinking; leadership/accountability; operational controls; performance evaluation (monitoring/measurement/management review); planning of changes and objectives; continual improvement and corrective action; relationships between requirements; mandatory vs guidance.",
  buildCompetencyDomainPromptBlock(MASTERY_MAX_AUDIT_RATIO, MASTERY_MIN_AUDIT_RATIO),
  "Each question object MUST include: question, options (A–D), correct_answer, explanation, standard, version, clause, subclause (when applicable), exam_level, difficulty, question_type, primary_knowledge_category, secondary_knowledge_categories (optional), competency_domain, iso_standard_category, source_document.",
  "Paraphrase requirements; do NOT paste substantial copyrighted standard text.",
  "RACI PROFILE (context only): Industry, Management level, and Department select which categories and role lens apply — NOT an excuse to invent crisis storylines or auditor-only exams.",
  buildKnowledgeCategoryPromptBlock(),
  `Across the exam, diversify primary_knowledge_category across these slugs: ${MASTERY_KNOWLEDGE_CATEGORIES.join(", ")}.`,
  `Across the exam, diversify competency_domain across these slugs: ${MASTERY_COMPETENCY_DOMAINS.join(", ")}.`,
  "Provide exactly FOUR single-select options (A–D). Exactly one option is defensibly correct under the cited requirement.",
  "ANTI-GUESSABILITY (HARD mandatory): All four options must be technically plausible and relevant to the same standard/clause/concept. Use subtle technical differences (related clauses, responsibilities, mandatory vs recommended, incomplete vs complete implementation, monitoring vs measurement vs evaluation vs review, correction vs corrective action).",
  "Do NOT use absolute trigger words that make options obviously wrong. Do NOT make the correct answer noticeably longer or more detailed. Do NOT invent false technical requirements solely to craft distractors.",
  "Do NOT use answer patterns that invite guessing (all/none of the above; one option clearly more complete). Keep option length and specificity consistent.",
  "LENGTH LIMITS: Stem preferably ≤90 words. Each option preferably ≤25 words. Keep option length/specificity consistent across A–D.",
  "Ground every requirement claim in the attached source material and/or the listed category catalog editions. If sources cannot support a competent question, omit that item rather than fabricating content.",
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

/** AI /quiz/generate accepts <= 30, but single 30-Q calls often return empty/non-JSON. */
const AI_MAX_QUESTIONS = 30;
const AI_SAFE_BATCH_SIZE = 15;
/** Attach multiple standards so exams cover ISO categories, not one lone standard. */
/** Attach several PDFs so one category family is not reduced to a single flagship standard. */
const AI_MAX_ATTACHED_FILES = 5;
/** Allow large normative PDFs (e.g. ISO 15189 ~5MB); still skip huge outliers. */
const AI_MAX_FILE_BYTES = 6 * 1024 * 1024;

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
  files: AttachedQuizFile[];
  batchLabel?: string;
}) => {
  const formData = new FormData();
  formData.append("context", JSON.stringify(params.contextPayload));
  formData.append("num_questions", String(params.numQuestions));
  formData.append("difficulty", params.difficulty);
  formData.append("difficulty_level", "EXPERT");

  for (const file of params.files) {
    formData.append("files", file.buffer, {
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
        timeout: 1000 * 60 * 5,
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

  // 🔥 STEP 1: AI suggestion api
  const suggestionRes = await axios.post(
    `${process.env.AI_BASE_URL}/discovery/iso-suggestions/advanced`,
    {
      industry,
      management_level,
      department,
      raci_profile: raciProfile,
      context_instruction: [
        "Suggest Must Know AND Good to Know ISO STANDARDS CATEGORY FAMILIES for this industry, management level, and department.",
        "Must Know = core categories for the role (e.g. EHS → Environmental Management + Occupational Health & Safety).",
        "Good to Know = supporting / integrated categories (e.g. for EHS also Quality Management, Auditing/19011, Risk Management/31000).",
        "For EACH category, list multiple CURRENT-edition ISO standards from that family — never only one or two flagship numbers (never only 14001+45001).",
        "Examples: Quality (9000/9001/9004/10000-series), Information Security (27000/27001/27002/27005/27007),",
        "Environmental (14001/14004/…), OH&S (45001/45002/45003/45004), Artificial Intelligence (42001/42005/…).",
        "Prefer the latest published edition year (e.g. ISO 14001:2026 over withdrawn ISO 14001:2015).",
        "Return a diverse set covering at least 2–4 categories when the profile supports it.",
        "Mastery Lab examines the WHOLE ISOBrain library category catalogs, not a single standard.",
      ].join(" "),
    },
    { timeout: 1000 * 60 * 2 },
  );

  console.log(
    "Suggestion API Response:",
    JSON.stringify(suggestionRes.data, null, 2),
  );

  const suggestions = suggestionRes?.data?.suggestions || [];

  if (!suggestions.length) {
    throw new Error("No ISO suggestions found");
  }

  // 🔥 normalize standards
  const normalizedStandards = suggestions.map((s: any) =>
    String(s.standard || "")
      .replace(/\//g, "-")
      .trim()
      .toLowerCase(),
  );

  console.log("Normalized Standards:", normalizedStandards);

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
  const isoNumbers = Array.from(
    new Set(
      normalizedStandards
        .map((std: string) => extractIsoNumber(std))
        .filter(Boolean) as string[],
    ),
  );

  console.log("ISO numbers for matching:", isoNumbers);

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

  const titleOrFilters = (needles: string[]) =>
    needles
      .filter((n) => n && n.length >= 3)
      .map((n) => ({
        title: { contains: n, mode: "insensitive" as const },
      }));

  /** Prefer newest edition year in title/version (e.g. 2026 over 2015). */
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
    // Strongly prefer suggestion-matched standards over unrelated category fill
    if (matchedSuggestion) score += 100;
    // Prefer requirements MSS titles over certification-body / guidance-only docs
    if (/\brequirements\b/i.test(t) && !/\bcertification of\b/i.test(t)) {
      score += 12;
    }
    if (/\bcertification of\b|\bbodies providing\b/i.test(t)) score -= 20;
    // Strongly prefer newer editions so withdrawn years (e.g. 14001:2015) lose to 2026
    const editionYear = extractEditionYear(title, version);
    if (editionYear >= 1990) score += editionYear - 1990;
    return score;
  };

  // Compact needles: ISO numbers + "ISO 9001" — avoid full suggestion strings / years
  const matchNeedles = Array.from(
    new Set(
      [...isoNumbers, ...isoNumbers.map((n) => `ISO ${n}`), ...isoNumbers.map((n) => `ISO/${n}`)]
        .map((s) => String(s || "").trim())
        .filter(Boolean),
    ),
  );

  // 🔥 STEP 2: match Documents Library
  let documents = matchNeedles.length
    ? await prisma.document.findMany({
        where: {
          status: "ACTIVE",
          OR: titleOrFilters(matchNeedles),
        },
        take: 30,
      })
    : [];

  // Rank by ISO number hit + newest edition year; drop unrelated year/noise matches
  documents = documents
    .map((d) => ({
      row: d,
      score: scoreSourceTitle(d.title, d.version),
    }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.row);

  console.log(
    "Matched Documents:",
    documents.map((d) => d.title),
  );

  // 🔥 STEP 3: also match Standards Library (ISOStandard) — primary store for PDFs
  let standards = matchNeedles.length
    ? await prisma.iSOStandard.findMany({
        where: {
          status: "ACTIVE",
          OR: titleOrFilters(matchNeedles),
        },
        include: { category: { select: { id: true, name: true } } },
        take: 40,
      })
    : [];

  standards = standards
    .map((s) => ({ row: s, score: scoreSourceTitle(s.title, null) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.row);

  console.log(
    "Matched ISOStandards:",
    standards.map((s) => s.title),
  );

  // Client requirement: Must Know / Good to Know = full ISOBrain library CATEGORIES
  // (every ACTIVE standard on that category page), not one flagship ISO number.
  const matchedCategoryIds = Array.from(
    new Set(
      standards
        .map((s) => s.categoryId)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  // Rank suggestion-matched categories by hit count
  const categoryHitCount = new Map<string, number>();
  for (const s of standards) {
    if (!s.categoryId) continue;
    categoryHitCount.set(
      s.categoryId,
      (categoryHitCount.get(s.categoryId) || 0) + 1,
    );
  }
  const rankedMatchedCategoryIds = [...matchedCategoryIds].sort(
    (a, b) => (categoryHitCount.get(b) || 0) - (categoryHitCount.get(a) || 0),
  );

  // All library categories that have ACTIVE standards (website category list)
  const allLibraryCategories = await prisma.category.findMany({
    where: { isoStandards: { some: { status: "ACTIVE" } } },
    select: { id: true, name: true, slug: true },
    orderBy: { order: "asc" },
  });

  const { mustKnow, goodToKnow } = pickMustKnowGoodToKnowCategories({
    allCategories: allLibraryCategories,
    suggestionMatchedCategoryIds: rankedMatchedCategoryIds,
    industry: String(industry),
    department: String(department),
    mustKnowLimit: 2,
    goodToKnowLimit: 3,
  });

  const mustKnowCategoryIds = mustKnow.map((c) => c.id);
  const goodToKnowCategoryIds = goodToKnow.map((c) => c.id);

  const portfolioCategoryIds = Array.from(
    new Set([...mustKnowCategoryIds, ...goodToKnowCategoryIds]),
  );

  // Load the FULL category catalogs (same scope as website category pages)
  let categoryExpanded: Array<{
    title: string;
    fileUrl: string | null;
    categoryId: string | null;
    category?: { id: string; name: string } | null;
  }> = [];
  if (portfolioCategoryIds.length) {
    categoryExpanded = await prisma.iSOStandard.findMany({
      where: {
        status: "ACTIVE",
        categoryId: { in: portfolioCategoryIds },
      },
      include: { category: { select: { id: true, name: true } } },
      orderBy: { updatedAt: "desc" },
      take: 200,
    });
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
      categoryName: null as string | null,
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
  const requestedCount = Math.min(Number(num_questions) || 5, 30);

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
    instruction: [
      "Ground every question in the attached ISO source text and the ISOBrain category catalogs.",
      "Must Know / Good to Know are CATEGORY FAMILIES — use the whole catalog of each category (all standards on that library page), not one ISO number.",
      `Target about ${mustKnowCount} questions from Must Know categories and ${goodToKnowCount} from Good to Know categories.`,
      "Within each category, distribute across multiple standards (foundational + requirements + guidance) so learners discover unfamiliar standards.",
      "Cite ONLY the latest editions listed in category_standard_catalog / attached PDFs.",
      "Do not invent lengthy workplace crisis scenarios.",
    ].join(" "),
  };

  // Novelty: skip stems already shown to this user/guest
  const priorHashes = await loadPriorQuestionHashes({
    userId: userId || null,
    guestId: guestId || null,
  });

  // Instant-serve path: only active-campaign bank items (legacy scenario bank blocked)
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
  if (bankServed) {
    return bankServed;
  }

  // EXPERT intent is always explicit — even when AI API difficulty enum is "professional"
  // Full category catalogs (website parity) — do not truncate; AI must see every child standard
  const catalogSummary = Object.entries(categoryStandardCatalog)
    .map(([cat, titles]) => `${cat}: ${(titles as string[]).join(" | ")}`)
    .join(" || ");
  const catalogIsoNumbers = Array.from(
    new Set(
      Object.values(categoryStandardCatalog)
        .flat()
        .map((t) => extractIsoNumberFromTitle(String(t)))
        .filter(Boolean) as string[],
    ),
  ).sort();
  const standardsCoveragePlan = catalogIsoNumbers.length
    ? `Rotate cited standards across these ISO numbers from the category catalogs (roughly equal share; no single flagship may dominate): ${catalogIsoNumbers.map((n) => `ISO ${n}`).join(", ")}.`
    : "Rotate cited standards across every title in category_standard_catalog.";
  const contextPayload: Record<string, unknown> = {
    ...parsedContext,
    campaign_id: campaign.campaignId,
    prompt_version: campaign.promptVersion,
    exam_mode: "knowledge_based",
    raci_profile: raciProfile,
    exam_level: String(management_level),
    role_focus: roleFocus,
    suggestedStandards: normalizedStandards,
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
    rag_retrieval: ragHint,
    avoid_question_hashes: Array.from(priorHashes).slice(0, 40),
    difficulty_level: "EXPERT",
    difficulty_intent:
      "professionally challenging ISO competency examination with balanced domains",
    difficulty_instructions: [
      EXPERT_DIFFICULTY_INSTRUCTIONS,
      roleFocus,
      `Industry: ${industry}. Must Know category families: ${mustKnowCategoryNames.join(", ") || "from catalog"}. Good to Know category families: ${goodToKnowCategoryNames.join(", ") || "adjacent"}.`,
      `Target ~${mustKnowCount} Must Know + ~${goodToKnowCount} Good to Know questions.`,
      standardsCoveragePlan,
      "CRITICAL: Do NOT produce an exam that is mostly one standard (e.g. only ISO 15189, only ISO/IEC 27001, or only ISO 9001). Use the WHOLE category family as on isobrain.ai library category pages. Cap any single ISO number at roughly 1/6 of the exam.",
      `CRITICAL: Include roughly ${Math.round(MASTERY_MIN_AUDIT_RATIO * 100)}–${Math.round(MASTERY_MAX_AUDIT_RATIO * 100)}% auditing-domain items when the standards support them (not zero; not a majority). Deliberately cover performance evaluation, planning/change, and continual improvement alongside implementation, risk, leadership, and operations.`,
      `ISOBrain library category catalogs (latest editions only — cite these years): ${catalogSummary || "see attached PDFs"}.`,
      "Never cite outdated editions (e.g. ISO 14001:2015) when a newer library edition exists (e.g. ISO 14001:2026).",
    ].join(" "),
    purpose:
      "ISO Mastery Lab competency examination across full ISOBrain library CATEGORY FAMILIES (Must Know + Good to Know): balanced domains (not audit-dominated), clause-grounded, anti-guessable distractors, latest editions only.",
    timestamp: Date.now(),
  };

  // Target requested count; over-request within AI max for filter headroom.
  // Single 30-Q AI calls often return empty JSON — generate in safe batches instead.
  const generateCount = Math.min(
    AI_MAX_QUESTIONS,
    Math.max(requestedCount, Math.ceil(requestedCount * 1.2)),
  );

  // 🔥 download source PDFs once (reuse across batches).
  // Walk the pool until we successfully attach AI_MAX_ATTACHED_FILES
  // (retries once on transient socket failures).
  const attachedFiles: AttachedQuizFile[] = [];
  const downloadOne = async (
    file: SourceFile,
    attempt = 1,
  ): Promise<AttachedQuizFile | null> => {
    if (!file.fileUrl) return null;
    try {
      console.log(
        attempt > 1
          ? `Retrying download (${attempt}): ${file.title}`
          : `Downloading File: ${file.fileUrl}`,
      );
      const fileRes = await axios.get(file.fileUrl, {
        responseType: "arraybuffer",
        timeout: 1000 * 40,
        maxContentLength: 25 * 1024 * 1024,
      });
      const buffer = Buffer.from(fileRes.data);
      if (!buffer.length) {
        console.warn("Skipping empty file:", file.title);
        return null;
      }
      if (buffer.length > AI_MAX_FILE_BYTES) {
        console.warn(
          `Skipping oversized file (${Math.round(buffer.length / 1024)}KB):`,
          file.title,
        );
        return null;
      }
      const safeName = String(file.title || "document")
        .replace(/[^\w.\-]+/g, "_")
        .slice(0, 80);
      return {
        title: file.title,
        buffer,
        filename: `${safeName}.pdf`,
      };
    } catch (downloadErr: any) {
      const msg = downloadErr?.message || String(downloadErr);
      if (attempt < 2 && /hang up|ECONNRESET|ETIMEDOUT|timeout/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 800));
        return downloadOne(file, attempt + 1);
      }
      console.warn("Skipping failed document download:", file.title, msg);
      return null;
    }
  };

  for (const file of selectedFiles) {
    if (attachedFiles.length >= AI_MAX_ATTACHED_FILES) break;
    const got = await downloadOne(file);
    if (got) attachedFiles.push(got);
  }

  // If every candidate was oversized, retry with the smallest downloaded candidate
  if (!attachedFiles.length) {
    for (const file of selectedFiles) {
      if (!file.fileUrl) continue;
      try {
        const fileRes = await axios.get(file.fileUrl, {
          responseType: "arraybuffer",
          timeout: 1000 * 25,
          maxContentLength: 25 * 1024 * 1024,
        });
        const buffer = Buffer.from(fileRes.data);
        if (!buffer.length) continue;
        const safeName = String(file.title || "document")
          .replace(/[^\w.\-]+/g, "_")
          .slice(0, 80);
        attachedFiles.push({
          title: file.title,
          buffer,
          filename: `${safeName}.pdf`,
        });
        break;
      } catch {
        /* try next */
      }
    }
  }

  console.log(
    `Attached ${attachedFiles.length} document(s) for quiz generation`,
  );

  if (!attachedFiles.length) {
    throw new Error(
      "Unable to download any matched ISO source documents. Cannot generate clause-grounded questions without source material.",
    );
  }

  // 🔥 STEP 5: generate quiz in safe batches (15-Q chunks) to avoid OpenAI empty-JSON 500s
  const rawQuestions: any[] = [];
  let lastAiPayload: any = {};
  let remaining = generateCount;
  let batchIndex = 0;

  while (remaining > 0) {
    batchIndex += 1;
    const batchSize = Math.min(AI_SAFE_BATCH_SIZE, remaining);
    const batchLabel = `batch ${batchIndex}, n=${batchSize}`;
    console.log(`[MasteryQuiz] Generating ${batchLabel}…`);

    // Split catalog ISO numbers across batches so flagships (e.g. 15189) cannot monopolize
    const batchCountApprox = Math.max(
      1,
      Math.ceil(generateCount / AI_SAFE_BATCH_SIZE),
    );
    const chunkSize = Math.max(
      1,
      Math.ceil(catalogIsoNumbers.length / batchCountApprox),
    );
    const focusStart = ((batchIndex - 1) * chunkSize) % Math.max(1, catalogIsoNumbers.length);
    let batchFocusIso =
      catalogIsoNumbers.length <= 3
        ? catalogIsoNumbers
        : catalogIsoNumbers.slice(focusStart, focusStart + chunkSize);
    if (!batchFocusIso.length && catalogIsoNumbers.length) {
      batchFocusIso = catalogIsoNumbers.slice(0, chunkSize);
    }
    const batchFocusInstruction = batchFocusIso.length
      ? `This batch MUST cite these standards from the category catalogs (latest editions only), roughly evenly: ${batchFocusIso.map((n) => `ISO ${n}`).join(", ")}. HARD RULE: do not make more than ~20% of this batch about any single ISO number (especially not only ISO 15189 / 9001 / 27001 / 14001 / 45001). Prefer direct knowledge stems naming standard+clause.`
      : standardsCoveragePlan;

    let batchData: any;
    try {
      batchData = await callAiQuizGenerate({
        contextPayload: {
          ...contextPayload,
          batch_index: batchIndex,
          batch_focus_iso_numbers: batchFocusIso,
          difficulty_instructions: [
            contextPayload.difficulty_instructions,
            batchFocusInstruction,
          ].join(" "),
          timestamp: Date.now(),
        },
        numQuestions: batchSize,
        difficulty: resolvedDifficulty,
        files: attachedFiles,
        batchLabel,
      });
    } catch (batchErr: any) {
      const msg = String(batchErr?.message || batchErr);
      // One retry with a smaller chunk — keep multi-file attach so category diversity survives
      if (isEmptyAiJsonError(msg) && batchSize > 5) {
        const retrySize = Math.min(5, batchSize);
        console.warn(
          `[MasteryQuiz] Empty AI JSON on ${batchLabel}; retrying with n=${retrySize}`,
        );
        batchData = await callAiQuizGenerate({
          contextPayload: {
            ...contextPayload,
            batch_index: batchIndex,
            batch_focus_iso_numbers: batchFocusIso,
            retry: true,
            difficulty_instructions: [
              contextPayload.difficulty_instructions,
              batchFocusInstruction,
            ].join(" "),
            timestamp: Date.now(),
          },
          numQuestions: retrySize,
          difficulty: resolvedDifficulty,
          files: attachedFiles,
          batchLabel: `${batchLabel} retry`,
        });
      } else {
        throw batchErr;
      }
    }

    lastAiPayload = batchData || {};
    const batchQuestions = Array.isArray(batchData?.questions)
      ? batchData.questions
      : [];
    rawQuestions.push(...batchQuestions);
    remaining -= batchSize;

    if (!batchQuestions.length) {
      console.warn(
        `[MasteryQuiz] ${batchLabel} returned 0 questions; stopping further batches`,
      );
      break;
    }
  }

  // Newest library edition year per ISO number (reject/repair outdated citations)
  const newestYearByIso = new Map<string, number>();
  for (const src of selectedFiles) {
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
    sourceDocuments: attachedFiles.map((f) => f.title),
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
    !aiTitle || isSingleStandardExamTitle(aiTitle)
      ? categoryFamilyTitle
      : aiTitle;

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
    },
    validation: metadata.validation,
    served_from: "live_generate",
  };
};

export const QuizService = {
  generateQuizAndSave,
  generateQuiz,
};
