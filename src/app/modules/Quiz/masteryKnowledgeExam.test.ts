/**
 * Lightweight checks for knowledge-exam campaign helpers (no DB).
 * Run: npx ts-node --transpile-only src/app/modules/Quiz/masteryKnowledgeExam.test.ts
 */
import assert from "assert";
import {
  MASTERY_KNOWLEDGE_CATEGORIES,
  normalizeKnowledgeCategory,
} from "./masteryKnowledgeCategories";
import {
  getActiveMasteryCampaign,
  MASTERY_PROMPT_VERSION,
} from "./masteryCampaign";
import {
  looksLikeAuditDomainQuestion,
  normalizeCompetencyDomain,
  MASTERY_COMPETENCY_DOMAINS,
  MASTERY_MAX_AUDIT_RATIO,
  MASTERY_MIN_AUDIT_RATIO,
  isAuditorFocusedProfile,
  inferCompetencyDomainFromContent,
} from "./masteryCompetencyDomains";
import {
  shuffleMasteryQuestionOptions,
} from "./masteryOptionShuffle";
import { scoreAgainstTrustedExam } from "../Gamification/xp.integrity";
import {
  looksLikeLengthyScenarioStem,
  looksLikeSituationalVignette,
  looksLikeGenericCommonSenseStem,
  hasObviousAbsoluteDistractor,
  validateMasteryQuestion,
  selectKnowledgePublishSet,
} from "./masteryQuestionValidation";

assert.equal(MASTERY_KNOWLEDGE_CATEGORIES.length, 14);
assert.equal(normalizeKnowledgeCategory("Structural"), "structural");
assert.equal(normalizeKnowledgeCategory("a priori"), "a_priori");
assert.equal(normalizeKnowledgeCategory("not-a-real-cat"), "");

assert.ok(MASTERY_COMPETENCY_DOMAINS.includes("auditing"));
assert.equal(normalizeCompetencyDomain("Risk Management"), "risk");
assert.equal(normalizeCompetencyDomain("audit"), "auditing");
assert.equal(isAuditorFocusedProfile("Senior", "Internal Audit"), true);
assert.equal(isAuditorFocusedProfile("Senior", "Operations"), false);
assert.ok(MASTERY_MAX_AUDIT_RATIO <= 0.35 && MASTERY_MAX_AUDIT_RATIO >= 0.1);
assert.ok(MASTERY_MIN_AUDIT_RATIO <= MASTERY_MAX_AUDIT_RATIO);
assert.ok(MASTERY_MIN_AUDIT_RATIO >= 0.05);

assert.equal(
  inferCompetencyDomainFromContent(
    "Under ISO 9001:2015 clause 4.1, which approach best establishes relevant internal and external issues affecting intended QMS outcomes?",
    "Clause 4.1 requires determining internal and external issues.",
    undefined,
    "risk", // mismatched AI label — content is context
  ),
  "context",
);
assert.equal(
  inferCompetencyDomainFromContent(
    "Under ISO 9001:2015 clause 9.3, which management review input is required regarding process performance?",
    "Management review evaluates performance and effectiveness.",
    undefined,
    "leadership",
  ),
  "performance",
);

assert.equal(
  looksLikeAuditDomainQuestion(
    "Under ISO 22301:2019 clause 4.1, an organization identifies cyberattack, pandemic, and supplier insolvency as external issues but records no internal issues. Which audit conclusion is most appropriate?",
    [
      { label: "A", text: "Conformity, because internal issues are addressed implicitly" },
      { label: "B", text: "Minor nonconformity, because internal and external issues must both be determined" },
      { label: "C", text: "Major nonconformity, because missing internal issues invalidates the BCMS" },
      { label: "D", text: "Opportunity for improvement, because clause 4.1 requires only consideration" },
    ],
  ),
  true,
);
assert.equal(
  looksLikeAuditDomainQuestion(
    "Under ISO 22301:2019 clause 4.1, which statement correctly describes determining internal and external issues?",
    [
      { label: "A", text: "Only external issues must be determined" },
      { label: "B", text: "Relevant internal and external issues must both be determined" },
      { label: "C", text: "Issues are optional if risks are assessed elsewhere" },
      { label: "D", text: "Only interested-party needs replace context analysis" },
    ],
  ),
  false,
);

const campaign = getActiveMasteryCampaign();
assert.equal(campaign.mode, "knowledge_based");
assert.equal(campaign.promptVersion, MASTERY_PROMPT_VERSION);
assert.equal(campaign.promptVersion, "knowledge-exam-v8-shuffle-audit-balance");
assert.equal(campaign.previousStatus, "closed");

assert.equal(
  looksLikeGenericCommonSenseStem("What is the purpose of ISO?"),
  true,
);
assert.equal(
  looksLikeLengthyScenarioStem(
    "A 12-person startup faces a whistleblower report and a surveillance visit in 10 days after a merger integration crisis; what should the manager do next as the most appropriate response to escalate the situation immediately?",
  ),
  true,
);

assert.equal(
  looksLikeSituationalVignette(
    "A university identifies learners and employers as interested parties but does not determine which requirements are relevant. Which interpretation is strongest?",
  ),
  true,
);
assert.equal(
  looksLikeSituationalVignette(
    "Under ISO 21001:2018 clause 4.2, which statement correctly describes determining relevant interested-party requirements?",
  ),
  false,
);

assert.equal(
  hasObviousAbsoluteDistractor([
    { label: "A", text: "Always ignore the clause" },
    { label: "B", text: "Never keep records" },
    { label: "C", text: "Retain documented information as required" },
    { label: "D", text: "Review competence periodically" },
  ]),
  true,
);

const inferredCategory = validateMasteryQuestion(
  {
    question:
      "Under ISO 9001:2015 clause 7.5.3, which statement correctly reflects control of documented information?",
    options: {
      A: "Only external documents require distribution control",
      B: "Documented information required by the QMS shall be controlled",
      C: "Verbal instructions always replace documented information",
      D: "Obsolete documents may remain in use without identification",
    },
    correct_answer: "B",
    explanation:
      "Clause 7.5.3 requires control of documented information required by the quality management system and by this International Standard.",
    standard: "ISO 9001:2015",
    version: "2015",
    clause: "7.5.3",
    difficulty: "expert",
  },
  0,
  new Set(),
);
assert.equal(inferredCategory.ok, true);
if (inferredCategory.ok) {
  assert.ok(inferredCategory.question.primary_knowledge_category);
}

const rejectedNoClause = validateMasteryQuestion(
  {
    question:
      "Which statement best describes how documented information should be controlled in a quality management system?",
    options: {
      A: "Only external documents require distribution control",
      B: "Documented information required by the QMS shall be controlled",
      C: "Verbal instructions always replace documented information",
      D: "Obsolete documents may remain in use without identification",
    },
    correct_answer: "B",
    explanation:
      "Documented information required by the quality management system shall be controlled for distribution and changes as applicable.",
    standard: "ISO 9001:2015",
    primary_knowledge_category: "explicit",
    difficulty: "expert",
  },
  1,
  new Set(),
);
assert.equal(rejectedNoClause.ok, false);

const accepted = validateMasteryQuestion(
  {
    question:
      "Under ISO 9001:2015 clause 7.5.3, which statement correctly reflects control of documented information?",
    options: {
      A: "Only external documents require distribution control",
      B: "Documented information required by the QMS shall be controlled",
      C: "Verbal instructions always replace documented information",
      D: "Obsolete documents may remain in use without identification",
    },
    correct_answer: "B",
    explanation:
      "Clause 7.5.3 requires control of documented information required by the quality management system and by this International Standard, including distribution and changes as applicable.",
    standard: "ISO 9001:2015",
    version: "2015",
    clause: "7.5.3",
    primary_knowledge_category: "explicit",
    secondary_knowledge_categories: ["declarative"],
    difficulty: "expert",
    exam_level: "Entry",
  },
  2,
  new Set(),
);
assert.equal(accepted.ok, true);
if (accepted.ok) {
  assert.equal(accepted.question.primary_knowledge_category, "explicit");
  assert.equal(accepted.question.difficulty, "expert");
  assert.equal(accepted.question.clause, "7.5.3");
}

const publish = selectKnowledgePublishSet(
  [
    {
      id: "1",
      question:
        "Under ISO 9001:2015 clause 4.1, which statement is correct about understanding the organization and its context?",
      primary_knowledge_category: "explicit",
      qualityScore: 80,
    },
    {
      id: "2",
      question:
        "Under ISO 9001:2015 clause 7.2, which statement correctly describes competence?",
      primary_knowledge_category: "procedural",
      qualityScore: 78,
    },
    {
      id: "3",
      question:
        "A university identifies learners as interested parties but skips relevance determination. Which interpretation is strongest?",
      primary_knowledge_category: "situational",
      qualityScore: 70,
    },
    {
      id: "4",
      question:
        "A company documents risks but never reviews them. Which interpretation is strongest?",
      primary_knowledge_category: "situational",
      qualityScore: 68,
    },
    {
      id: "5",
      question:
        "Under ISO 9001:2015 clause 9.1.1, which monitoring statement is correct?",
      primary_knowledge_category: "empirical",
      qualityScore: 82,
    },
    {
      id: "6",
      question:
        "Under ISO 9001:2015 clause 5.1.1, which leadership requirement is correctly stated?",
      primary_knowledge_category: "conceptual",
      qualityScore: 81,
    },
  ] as any,
  5,
);
assert.equal(publish.length, 5);
const sitCount = publish.filter((q) =>
  looksLikeSituationalVignette(q.question),
).length;
assert.ok(sitCount <= 1, `situational cap exceeded: ${sitCount}`);
assert.ok(
  publish.some((q) => q.primary_knowledge_category === "explicit"),
  "expected category diversity to include explicit",
);

// Audit-domain publish cap: enough non-audit alternatives → ≤20% of target
const auditHeavyPool = Array.from({ length: 20 }, (_, i) => {
  const isAudit = i < 12;
  return {
    id: `a${i}`,
    question: isAudit
      ? `Under ISO 9001:2015 clause 4.${(i % 5) + 1}, which audit conclusion is most appropriate when evidence is incomplete?`
      : `Under ISO 9001:2015 clause 7.${(i % 5) + 1}, which statement correctly reflects the competence requirement?`,
    options: isAudit
      ? [
          { label: "A", text: "Conformity because documentation exists" },
          { label: "B", text: "Minor nonconformity for incomplete evidence" },
          { label: "C", text: "Major nonconformity invalidating the QMS" },
          { label: "D", text: "Opportunity for improvement only" },
        ]
      : [
          { label: "A", text: "Competence is optional for contractors" },
          { label: "B", text: "Persons doing work under control must be competent" },
          { label: "C", text: "Only managers require documented competence" },
          { label: "D", text: "Training records replace competence requirements" },
        ],
    primary_knowledge_category: isAudit ? "conditional" : "procedural",
    competency_domain: isAudit ? "auditing" : "implementation",
    qualityScore: isAudit ? 95 - i : 88 - (i - 12),
  };
});
const auditCapped = selectKnowledgePublishSet(auditHeavyPool as any, 10, {
  maxAuditRatio: 0.2,
});
assert.equal(auditCapped.length, 10);
const auditSelected = auditCapped.filter((q) =>
  looksLikeAuditDomainQuestion(q.question, (q as any).options),
).length;
assert.ok(
  auditSelected <= 2,
  `audit cap exceeded: ${auditSelected}/10 (expected ≤2)`,
);
assert.ok(
  auditCapped.filter((q) => (q as any).competency_domain === "implementation")
    .length >= 8,
  "expected non-audit implementation items to dominate the publish set",
);

// Soft min-audit: when pool has audit items, include at least floor(10*0.1)=1
const minAuditSet = selectKnowledgePublishSet(auditHeavyPool as any, 10, {
  maxAuditRatio: 0.2,
  minAuditRatio: 0.1,
});
const minAuditCount = minAuditSet.filter((q) =>
  looksLikeAuditDomainQuestion(q.question, (q as any).options),
).length;
assert.ok(
  minAuditCount >= 1 && minAuditCount <= 2,
  `expected audit share 1–2, got ${minAuditCount}`,
);

// Shuffle + score integrity: start from each letter, shuffle, score still works
const letterSeeds = [0.11, 0.33, 0.55, 0.77];
for (let li = 0; li < 4; li++) {
  const letter = String.fromCharCode(65 + li) as "A" | "B" | "C" | "D";
  const correctText = "Persons doing work under control must be competent";
  const distractors = [
    "Competence is optional for contractors",
    "Only managers require documented competence",
    "Training records replace competence requirements",
  ];
  const arranged = [...distractors];
  arranged.splice(li, 0, correctText);
  let ri = 0;
  const seed = letterSeeds[li];
  const q = shuffleMasteryQuestionOptions(
    {
      id: `shuf-${letter}`,
      question:
        "Under ISO 9001:2015 clause 7.2, which statement correctly reflects competence?",
      options: arranged.map((text, i) => ({
        label: String.fromCharCode(65 + i),
        text,
      })),
      answer: letter,
      explanation: `Option ${letter} reflects clause 7.2.`,
    },
    () => {
      ri += 1;
      return (seed * ri) % 1;
    },
  );
  assert.equal(
    q.options.find((o) => o.label === q.answer)?.text,
    correctText,
  );
  assert.ok(["A", "B", "C", "D"].includes(q.answer));
  const scored = scoreAgainstTrustedExam(
    [
      {
        id: q.id,
        question: q.question,
        options: q.options,
        answer: q.answer,
      },
    ],
    [{ questionId: q.id, selected_answer: q.answer }],
  );
  assert.equal(scored.rightAns, 1);
  assert.equal(scored.score, 100);
}

console.log("masteryKnowledgeExam.test.ts: OK");
