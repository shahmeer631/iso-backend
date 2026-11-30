/**
 * Live Mastery Lab question-quality audit (no DB writes).
 * Uses the updated prompt contract + AI /quiz/generate against synthetic
 * normative grounding PDFs (clause structure cues only).
 *
 * Run: npx ts-node --transpile-only scripts/masteryQuestionQualityAudit.ts
 */
import fs from "fs";
import path from "path";
import axios from "axios";
import FormData from "form-data";
import PDFDocument from "pdfkit";
import dotenv from "dotenv";

dotenv.config({ path: path.join(__dirname, "..", ".env") });

import {
  buildCompetencyDomainPromptBlock,
  looksLikeAuditDomainQuestion,
  MASTERY_COMPETENCY_DOMAINS,
  MASTERY_MAX_AUDIT_RATIO,
  MASTERY_MIN_AUDIT_RATIO,
  resolveCompetencyDomain,
  MasteryCompetencyDomain,
} from "../src/app/modules/Quiz/masteryCompetencyDomains";
import { shuffleMasteryExamOptions } from "../src/app/modules/Quiz/masteryOptionShuffle";
import {
  buildKnowledgeCategoryPromptBlock,
  MASTERY_KNOWLEDGE_CATEGORIES,
} from "../src/app/modules/Quiz/masteryKnowledgeCategories";
import {
  filterValidatedMasteryQuestions,
  hasObviousAbsoluteDistractor,
  selectKnowledgePublishSet,
} from "../src/app/modules/Quiz/masteryQuestionValidation";
import { MASTERY_PROMPT_VERSION } from "../src/app/modules/Quiz/masteryCampaign";
import { randomUUID } from "crypto";

const AI_BASE = String(process.env.AI_BASE_URL || "").replace(/\/$/, "");
const OUT_DIR = path.join(__dirname, "..", ".tmp", "mastery-quality-audit");
const QUESTIONS_PER_PROFILE = 12;

type Profile = {
  id: string;
  industry: string;
  management_level: string;
  department: string;
  catalog: Record<string, string[]>;
  groundingStandards: Array<{ title: string; body: string }>;
};

const ROLE_FOCUS: Record<string, string> = {
  Entry:
    "ROLE FOCUS — ENTRY: Fundamental concepts, basic terminology, core requirements, straightforward practical application, and basic organizational responsibilities. Simple meaningful scenarios — NOT strategic top-management vignettes. Include a small share of straightforward internal-audit concepts when applicable.",
  Intermediate:
    "ROLE FOCUS — INTERMEDIATE: Applying requirements, process understanding, risk-based thinking, and practical operational decisions. Cover implementation, planning, operations, performance, and improvement — with a modest audit share when applicable.",
  Manager:
    "ROLE FOCUS — MANAGER: Organizational implementation, process coordination, risk-based decisions, leadership accountability, management review. Include ~10–20% auditing-domain items when applicable; do not fill with NC-classification stems.",
  Senior:
    "ROLE FOCUS — SENIOR: Strategic decisions, complex scenarios, organizational effectiveness, integration across clauses. Prefer management, risk, performance, and improvement decisions with a modest legitimate audit share.",
};

const DIFFICULTY_CORE = [
  "Generate professionally challenging ISO COMPETENCY examination questions grounded in the attached source documents AND the ISOBrain library category catalogs provided in context.",
  "PURPOSE: Assess comprehensive knowledge, understanding, and practical competency of the selected standards — NOT primarily auditing skill.",
  "FORMAT MIX: Combine (1) direct knowledge/interpretative probes citing the standard + clause and (2) short applied professional scenarios. Avoid long crisis vignettes.",
  "Applied scenarios MUST still name the standard + clause and ask what a competent professional should do — NOT \"which audit conclusion is most appropriate\" as the default pattern.",
  "CLAUSE SPECIFICITY (HARD): Every question MUST include standard, version, clause. Inventing clause numbers is forbidden.",
  "COMPETENCY DOMAIN (HARD): Every question MUST set competency_domain to exactly one slug from the competency domain list. Diversify domains; keep auditing ≤ ~20% of the exam.",
  "Each question object MUST include: question, options (A–D), correct_answer, explanation, standard, version, clause, primary_knowledge_category, competency_domain, iso_standard_category, source_document.",
  "ANTI-GUESSABILITY (HARD): All four options must be technically plausible and similar in length/structure. Distractors = realistic misunderstandings. Do NOT make the correct answer longer or more detailed. Avoid all/none of the above.",
  "LENGTH LIMITS: Stem preferably ≤90 words. Each option preferably ≤25 words.",
  buildKnowledgeCategoryPromptBlock(),
  buildCompetencyDomainPromptBlock(MASTERY_MAX_AUDIT_RATIO, MASTERY_MIN_AUDIT_RATIO),
  `Diversify competency_domain across: ${MASTERY_COMPETENCY_DOMAINS.join(", ")}.`,
  `Diversify primary_knowledge_category across: ${MASTERY_KNOWLEDGE_CATEGORIES.join(", ")}.`,
  `Include roughly ${Math.round(MASTERY_MIN_AUDIT_RATIO * 100)}–${Math.round(MASTERY_MAX_AUDIT_RATIO * 100)}% auditing-domain items when applicable; deliberately cover performance, planning, and improvement.`,
].join(" ");

const PROFILES: Profile[] = [
  {
    id: "construction-senior-bcm",
    industry: "Construction & Engineering",
    management_level: "Senior",
    department: "Business Continuity",
    catalog: {
      "Business Continuity": [
        "ISO 22301:2019",
        "ISO 22313:2020",
        "ISO 22316:2017",
      ],
      "Risk Management": ["ISO 31000:2018", "ISO 31010:2019"],
      Auditing: ["ISO 19011:2018"],
    },
    groundingStandards: [
      {
        title: "ISO 22301:2019 Business continuity management systems",
        body: [
          "ISO 22301:2019 Business continuity management systems — Requirements.",
          "Clause 4.1 Understanding the organization and its context: determine external and internal issues relevant to purpose and affecting ability to achieve intended BCMS outcomes.",
          "Clause 4.2 Understanding needs and expectations of interested parties.",
          "Clause 5.1 Leadership and commitment. Clause 5.2 Policy. Clause 5.3 Roles, responsibilities and authorities.",
          "Clause 6.1 Actions to address risks and opportunities. Clause 6.2 Business continuity objectives. Clause 6.3 Planning of changes.",
          "Clause 7 Support: resources, competence, awareness, communication, documented information.",
          "Clause 8 Operation: operational planning and control, business impact analysis, risk assessment, BC strategies and solutions, plans and procedures, exercise programme.",
          "Clause 9 Performance evaluation: monitoring, measurement, analysis, evaluation, internal audit, management review.",
          "Clause 10 Improvement: nonconformity and corrective action, continual improvement.",
        ].join("\n"),
      },
      {
        title: "ISO 31000:2018 Risk management — Guidelines",
        body: [
          "ISO 31000:2018 Risk management — Guidelines.",
          "Principles: integrated, structured, customized, inclusive, dynamic, best available information, human/cultural factors, continual improvement.",
          "Framework: leadership and commitment, integration, design, implementation, evaluation, improvement.",
          "Process: communication and consultation; scope, context, criteria; risk assessment (identify, analyze, evaluate); risk treatment; monitoring and review; recording and reporting.",
        ].join("\n"),
      },
    ],
  },
  {
    id: "healthcare-entry-quality",
    industry: "Healthcare",
    management_level: "Entry",
    department: "Quality",
    catalog: {
      "Quality Management": ["ISO 9001:2015", "ISO 9000:2015", "ISO 9004:2018"],
      "Medical Laboratories": ["ISO 15189:2022"],
    },
    groundingStandards: [
      {
        title: "ISO 9001:2015 Quality management systems — Requirements",
        body: [
          "ISO 9001:2015 Quality management systems — Requirements.",
          "4.1 Context of the organization. 4.2 Interested parties. 4.3 Scope. 4.4 QMS and its processes.",
          "5 Leadership. 6 Planning (risks/opportunities, objectives, changes). 7 Support (resources, competence, awareness, communication, documented information).",
          "8 Operation (operational planning, requirements for products/services, design, external providers, production, release, nonconforming outputs).",
          "9 Performance evaluation. 10 Improvement.",
        ].join("\n"),
      },
    ],
  },
  {
    id: "it-manager-infosec",
    industry: "Information Technology",
    management_level: "Manager",
    department: "Information Security",
    catalog: {
      "Information Security": [
        "ISO/IEC 27001:2022",
        "ISO/IEC 27002:2022",
        "ISO/IEC 27000:2018",
      ],
      "Risk Management": ["ISO 31000:2018"],
    },
    groundingStandards: [
      {
        title: "ISO/IEC 27001:2022 Information security management systems",
        body: [
          "ISO/IEC 27001:2022 Information security, cybersecurity and privacy protection — Information security management systems — Requirements.",
          "4 Context. 5 Leadership. 6 Planning (risks/opportunities, information security objectives, planning of changes).",
          "6.1.2 Information security risk assessment. 6.1.3 Information security risk treatment. Statement of Applicability.",
          "7 Support. 8 Operation. 9 Performance evaluation. 10 Improvement.",
          "Annex A controls reference ISO/IEC 27002:2022 themes (organizational, people, physical, technological).",
        ].join("\n"),
      },
    ],
  },
  {
    id: "manufacturing-intermediate-ops",
    industry: "Manufacturing",
    management_level: "Intermediate",
    department: "Operations",
    catalog: {
      "Occupational Health & Safety": [
        "ISO 45001:2018",
        "ISO 45002:2023",
        "ISO 45003:2021",
      ],
      "Quality Management": ["ISO 9001:2015"],
      "Environmental Management": ["ISO 14001:2015"],
    },
    groundingStandards: [
      {
        title: "ISO 45001:2018 Occupational health and safety management systems",
        body: [
          "ISO 45001:2018 Occupational health and safety management systems — Requirements with guidance for use.",
          "4 Context (workers and other interested parties). 5 Leadership and worker participation. 5.4 Consultation and participation of workers.",
          "6 Planning: hazard identification, assessment of OH&S risks and opportunities, legal requirements, OH&S objectives.",
          "7 Support. 8 Operation: operational planning and control, emergency preparedness and response, management of change, procurement.",
          "9 Performance evaluation. 10 Improvement: incident, nonconformity and corrective action, continual improvement.",
        ].join("\n"),
      },
    ],
  },
];

const makePdfBuffer = (title: string, body: string): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50 });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c as Buffer));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.fontSize(14).text(title, { underline: true });
    doc.moveDown();
    doc.fontSize(10).text(body, { align: "left" });
    doc.end();
  });

const wordCount = (s: string) =>
  String(s || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

const inferDomain = (q: any): MasteryCompetencyDomain =>
  resolveCompetencyDomain({
    question: String(q.question || ""),
    explanation: String(q.explanation || ""),
    options: q.options,
    aiDomain: q.competency_domain,
  });

const optionStats = (q: any) => {
  const opts = Array.isArray(q.options)
    ? q.options.map((o: any) =>
        typeof o === "string" ? o : String(o?.text || ""),
      )
    : Object.values(q.options || {}).map((v) => String(v));
  const lens = opts.map((t) => wordCount(t));
  const max = Math.max(...lens, 0);
  const min = Math.min(...lens.filter((n) => n > 0), max || 0);
  const answer = String(q.correct_answer || q.answer || "").trim().toUpperCase();
  let correctText = "";
  if (Array.isArray(q.options)) {
    const hit = q.options.find(
      (o: any) => String(o?.label || "").toUpperCase() === answer,
    );
    correctText = hit ? String(hit.text || "") : "";
  } else if (q.options && typeof q.options === "object") {
    correctText = String((q.options as any)[answer] || "");
  }
  const correctLen = wordCount(correctText);
  const avgOthers =
    lens.filter((_, i) => {
      const label = Array.isArray(q.options)
        ? String(q.options[i]?.label || String.fromCharCode(65 + i)).toUpperCase()
        : Object.keys(q.options || {})[i];
      return String(label).toUpperCase() !== answer;
    }).reduce((a, b) => a + b, 0) / Math.max(1, lens.length - 1);

  const normalized = Array.isArray(q.options)
    ? q.options.map((o: any, i: number) => ({
        label: String(o?.label || String.fromCharCode(65 + i)),
        text: String(o?.text || o || ""),
      }))
    : Object.entries(q.options || {}).map(([label, text]) => ({
        label: String(label),
        text: String(text),
      }));

  return {
    lengths: lens,
    max,
    min,
    lengthSpread: max - min,
    correctLongerThanOthers: correctLen >= avgOthers + 6,
    absoluteDistractors: hasObviousAbsoluteDistractor(normalized),
    ncGradingOptions:
      /\bminor\s+nonconformit/i.test(normalized.map((o) => o.text).join(" ")) &&
      /\bmajor\s+nonconformit/i.test(normalized.map((o) => o.text).join(" ")),
  };
};

async function generateForProfile(profile: Profile) {
  const files: Array<{ title: string; buffer: Buffer; filename: string }> = [];
  for (const g of profile.groundingStandards) {
    const buffer = await makePdfBuffer(g.title, g.body);
    files.push({
      title: g.title,
      buffer,
      filename: `${g.title.replace(/[^\w.\-]+/g, "_").slice(0, 60)}.pdf`,
    });
  }

  const roleFocus =
    ROLE_FOCUS[profile.management_level] || ROLE_FOCUS.Senior;
  const catalogSummary = Object.entries(profile.catalog)
    .map(([cat, titles]) => `${cat}: ${titles.join(" | ")}`)
    .join(" || ");

  const contextPayload = {
    industry: profile.industry,
    management_level: profile.management_level,
    department: profile.department,
    exam_mode: "knowledge_based",
    prompt_version: MASTERY_PROMPT_VERSION,
    competency_domains: [...MASTERY_COMPETENCY_DOMAINS],
    max_audit_domain_ratio: MASTERY_MAX_AUDIT_RATIO,
    knowledge_categories: [...MASTERY_KNOWLEDGE_CATEGORIES],
    category_standard_catalog: profile.catalog,
    difficulty_level: "EXPERT",
    difficulty_intent:
      "professionally challenging ISO competency examination with balanced domains",
    difficulty_instructions: [
      DIFFICULTY_CORE,
      roleFocus,
      `Industry: ${profile.industry}.`,
      `CRITICAL: Cap audit-domain questions at roughly ${Math.round(MASTERY_MAX_AUDIT_RATIO * 100)}% of the exam.`,
      `ISOBrain library category catalogs: ${catalogSummary}.`,
    ].join(" "),
    purpose:
      "ISO Mastery Lab competency examination: balanced domains (not audit-dominated), clause-grounded, anti-guessable distractors.",
    timestamp: Date.now(),
  };

  const formData = new FormData();
  formData.append("context", JSON.stringify(contextPayload));
  formData.append("num_questions", String(QUESTIONS_PER_PROFILE));
  formData.append("difficulty", "professional");
  formData.append("difficulty_level", "EXPERT");
  for (const f of files) {
    formData.append("files", f.buffer, {
      filename: f.filename,
      contentType: "application/pdf",
    });
  }

  const aiRes = await axios.post(`${AI_BASE}/quiz/generate`, formData, {
    headers: formData.getHeaders(),
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    timeout: 1000 * 60 * 5,
  });

  const rawQuestions = Array.isArray(aiRes.data?.questions)
    ? aiRes.data.questions
    : Array.isArray(aiRes.data)
      ? aiRes.data
      : [];

  const { accepted, rejected } = filterValidatedMasteryQuestions(
    rawQuestions,
    () => randomUUID(),
  );
  const publishRaw = selectKnowledgePublishSet(accepted, QUESTIONS_PER_PROFILE, {
    maxAuditRatio: MASTERY_MAX_AUDIT_RATIO,
    minAuditRatio: MASTERY_MIN_AUDIT_RATIO,
  });
  const publish = shuffleMasteryExamOptions(publishRaw);

  return { rawQuestions, accepted, rejected, publish, contextPayload };
}

async function main() {
  if (!AI_BASE) {
    throw new Error("AI_BASE_URL missing");
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const report: any = {
    generatedAt: new Date().toISOString(),
    promptVersion: MASTERY_PROMPT_VERSION,
    maxAuditRatio: MASTERY_MAX_AUDIT_RATIO,
    questionsPerProfile: QUESTIONS_PER_PROFILE,
    sourceMode: "synthetic_pdf",
    note:
      "Live AI generation using updated Mastery prompt contract (v8). Synthetic clause-outline PDFs (not full ISO Library attach). No scoring/threshold changes.",
    profiles: [] as any[],
    aggregate: {} as any,
  };

  const allReviewed: any[] = [];

  for (const profile of PROFILES) {
    console.log(`\n=== Generating: ${profile.id} ===`);
    try {
      const result = await generateForProfile(profile);
      const reviewed = (result.publish.length ? result.publish : result.accepted).map(
        (q: any) => {
          const domain = inferDomain(q);
          const opts = optionStats(q);
          const audit =
            domain === "auditing" ||
            looksLikeAuditDomainQuestion(q.question, q.options);
          return {
            profileId: profile.id,
            question: q.question,
            standard: q.standard,
            clause: q.clause,
            competency_domain: q.competency_domain || domain,
            inferred_domain: domain,
            primary_knowledge_category: q.primary_knowledge_category,
            correct_answer: q.answer || q.correct_answer,
            options: q.options,
            explanation: q.explanation,
            audit,
            option_quality: opts,
            qualityScore: q.qualityScore,
          };
        },
      );

      const domainCounts: Record<string, number> = {};
      for (const r of reviewed) {
        domainCounts[r.inferred_domain] =
          (domainCounts[r.inferred_domain] || 0) + 1;
      }
      const auditCount = reviewed.filter((r) => r.audit).length;
      const obvious = reviewed.filter(
        (r) =>
          r.option_quality.correctLongerThanOthers ||
          r.option_quality.absoluteDistractors ||
          r.option_quality.lengthSpread >= 12,
      );
      const answerLetters: Record<string, number> = {};
      for (const r of reviewed) {
        const a = String(r.correct_answer || "").toUpperCase();
        if (a) answerLetters[a] = (answerLetters[a] || 0) + 1;
      }

      const profileReport = {
        id: profile.id,
        industry: profile.industry,
        management_level: profile.management_level,
        department: profile.department,
        rawCount: result.rawQuestions.length,
        acceptedCount: result.accepted.length,
        rejectedCount: result.rejected.length,
        rejectedReasons: result.rejected.slice(0, 8),
        reviewedCount: reviewed.length,
        domainCounts,
        answerLetters,
        auditCount,
        auditPct:
          reviewed.length > 0
            ? Math.round((auditCount / reviewed.length) * 1000) / 10
            : 0,
        obviousOptionIssues: obvious.length,
        questions: reviewed,
      };
      report.profiles.push(profileReport);
      allReviewed.push(...reviewed);

      fs.writeFileSync(
        path.join(OUT_DIR, `${profile.id}.json`),
        JSON.stringify(profileReport, null, 2),
      );
      console.log(
        `OK raw=${result.rawQuestions.length} accepted=${result.accepted.length} audit=${auditCount}/${reviewed.length}`,
      );
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.response?.data?.detail ||
        err?.message ||
        String(err);
      console.error(`FAIL ${profile.id}:`, msg);
      report.profiles.push({
        id: profile.id,
        error: typeof msg === "string" ? msg : JSON.stringify(msg),
      });
    }
  }

  const domainCounts: Record<string, number> = {};
  for (const r of allReviewed) {
    domainCounts[r.inferred_domain] = (domainCounts[r.inferred_domain] || 0) + 1;
  }
  const auditTotal = allReviewed.filter((r) => r.audit).length;
  const obviousTotal = allReviewed.filter(
    (r) =>
      r.option_quality.correctLongerThanOthers ||
      r.option_quality.absoluteDistractors ||
      r.option_quality.lengthSpread >= 12,
  ).length;
  const ncPattern = allReviewed.filter((r) => r.option_quality.ncGradingOptions)
    .length;

  // Near-duplicate stems (first 80 normalized chars)
  const stemKeys = allReviewed.map((r) =>
    String(r.question || "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .slice(0, 80),
  );
  const stemFreq = new Map<string, number>();
  for (const k of stemKeys) stemFreq.set(k, (stemFreq.get(k) || 0) + 1);
  const nearDupes = [...stemFreq.entries()].filter(([, n]) => n > 1);
  const answerLetters: Record<string, number> = {};
  for (const r of allReviewed) {
    const a = String(r.correct_answer || "").toUpperCase();
    if (a) answerLetters[a] = (answerLetters[a] || 0) + 1;
  }

  report.aggregate = {
    totalReviewed: allReviewed.length,
    domainCounts,
    auditCount: auditTotal,
    auditPct:
      allReviewed.length > 0
        ? Math.round((auditTotal / allReviewed.length) * 1000) / 10
        : 0,
    answerLetterCounts: answerLetters,
    obviousOptionIssueCount: obviousTotal,
    ncGradingPatternCount: ncPattern,
    nearDuplicateStemGroups: nearDupes.length,
  };

  fs.writeFileSync(
    path.join(OUT_DIR, "report.json"),
    JSON.stringify(report, null, 2),
  );
  console.log("\n=== AGGREGATE ===");
  console.log(JSON.stringify(report.aggregate, null, 2));
  console.log(`Wrote ${OUT_DIR}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
