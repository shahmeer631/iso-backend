/**
 * Mastery Lab competency domains for balanced exam generation.
 * Distinct from the 14 epistemological knowledge categories — these describe
 * WHAT area of professional ISO practice a question assesses.
 *
 * Client requirement: auditing must not dominate general competency exams
 * (target ~10–20% audit-domain items unless explicitly auditor-focused).
 */

export const MASTERY_COMPETENCY_DOMAINS = [
  "fundamentals",
  "implementation",
  "leadership",
  "risk",
  "operations",
  "context",
  "planning",
  "documentation",
  "performance",
  "improvement",
  "decision_making",
  "auditing",
] as const;

export type MasteryCompetencyDomain = (typeof MASTERY_COMPETENCY_DOMAINS)[number];

const DOMAIN_SET = new Set<string>(MASTERY_COMPETENCY_DOMAINS);

/** Max share of audit-domain questions in a published general competency exam. */
export const MASTERY_MAX_AUDIT_RATIO = Math.min(
  0.35,
  Math.max(
    0.1,
    Number(process.env.MASTERY_MAX_AUDIT_RATIO ?? 0.2) || 0.2,
  ),
);

/**
 * Soft minimum audit share when the generation pool has enough audit-domain items.
 * Does not invent audit questions — only prefers including available ones.
 */
export const MASTERY_MIN_AUDIT_RATIO = Math.min(
  MASTERY_MAX_AUDIT_RATIO,
  Math.max(
    0,
    Number(process.env.MASTERY_MIN_AUDIT_RATIO ?? 0.1) || 0.1,
  ),
);

export const normalizeCompetencyDomain = (
  raw?: string | null,
): MasteryCompetencyDomain | "" => {
  const key = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (DOMAIN_SET.has(key)) return key as MasteryCompetencyDomain;
  const aliases: Record<string, MasteryCompetencyDomain> = {
    audit: "auditing",
    auditor: "auditing",
    compliance: "auditing",
    compliance_assessment: "auditing",
    leadership_management: "leadership",
    management: "leadership",
    risk_based: "risk",
    risk_management: "risk",
    operational: "operations",
    operational_processes: "operations",
    organizational_context: "context",
    documented_information: "documentation",
    records: "documentation",
    performance_evaluation: "performance",
    continual_improvement: "improvement",
    professional_decision_making: "decision_making",
    standard_fundamentals: "fundamentals",
    practical_implementation: "implementation",
  };
  return aliases[key] || "";
};

export const isValidCompetencyDomain = (
  raw?: string | null,
): raw is MasteryCompetencyDomain => Boolean(normalizeCompetencyDomain(raw));

/** True when RACI profile is explicitly auditor-focused (allows higher audit ratio). */
export const isAuditorFocusedProfile = (
  managementLevel?: string | null,
  department?: string | null,
): boolean => {
  const blob = `${managementLevel || ""} ${department || ""}`.toLowerCase();
  return (
    /\b(?:internal\s+)?audit(?:or|ing)?\b/.test(blob) ||
    /\blead\s+auditor\b/.test(blob) ||
    /\bconformity\s+assessment\b/.test(blob)
  );
};

export const MASTERY_COMPETENCY_DOMAIN_GUIDANCE: Record<
  MasteryCompetencyDomain,
  string
> = {
  fundamentals:
    "Core principles, purpose, scope, terminology and requirements of the cited standard.",
  implementation:
    "How an organization implements requirements in real operational environments.",
  leadership:
    "Leadership commitments, responsibilities, organizational direction, accountability and management decisions.",
  risk: "Risk identification, analysis, assessment, treatment and risk-based decision-making.",
  operations:
    "Process controls, execution, planning, resource management and operational requirements.",
  context:
    "Internal and external issues, interested parties, organizational needs and strategic context.",
  planning:
    "Objectives, planning actions, managing change and aligning activities with requirements.",
  documentation:
    "Documented information, records, evidence and information management where applicable.",
  performance:
    "Monitoring, measurement, indicators, analysis, evaluation and management review.",
  improvement:
    "Corrective action, problem-solving, continual improvement, learning and effectiveness.",
  decision_making:
    "Applying requirements to realistic business situations and choosing appropriate professional actions.",
  auditing:
    "Audit methodology, evidence evaluation, findings, compliance assessment and audit-related decisions — include a modest share (~10–20%), not the majority.",
};

/**
 * Infer competency domain from stem/explanation/option meaning.
 * Does NOT map clause numbers alone (e.g. 4.x ≠ always context).
 * Prefer content signals; use AI label only when it agrees with content or
 * when content signals are weak.
 */
export const inferCompetencyDomainFromContent = (
  question: string,
  explanation?: string,
  options?:
    | Array<{ label?: string; text?: string } | string>
    | Record<string, string>,
  aiDomain?: string | null,
): MasteryCompetencyDomain => {
  const optionTexts = normalizeOptionTexts(options);
  const blob = `${question || ""}\n${explanation || ""}\n${optionTexts.join("\n")}`.toLowerCase();

  if (looksLikeAuditDomainQuestion(question, options)) {
    return "auditing";
  }

  const scores: Record<MasteryCompetencyDomain, number> = {
    fundamentals: 0,
    implementation: 0,
    leadership: 0,
    risk: 0,
    operations: 0,
    context: 0,
    planning: 0,
    documentation: 0,
    performance: 0,
    improvement: 0,
    decision_making: 0,
    auditing: 0,
  };

  const bump = (domain: MasteryCompetencyDomain, n: number, re: RegExp) => {
    if (re.test(blob)) scores[domain] += n;
  };

  bump(
    "context",
    3,
    /\b(internal and external issues|interested part(?:y|ies)|organizational context|needs and expectations|scope of the (?:qms|bcms|isms|oh&?s|ems))\b/,
  );
  bump(
    "leadership",
    3,
    /\b(top management|leadership and commitment|quality policy|oh&?s policy|information security policy|accountability for|demonstrate leadership)\b/,
  );
  bump(
    "risk",
    3,
    /\b(risk(?:s)? and opportunit|risk assessment|risk treatment|hazard identification|residual risk|statement of applicability)\b/,
  );
  bump(
    "planning",
    3,
    /\b(objectives and planning|planning of changes|quality objectives|oh&?s objectives|information security objectives|plan(?:ning)? actions to address)\b/,
  );
  bump(
    "documentation",
    3,
    /\b(documented information|control of documents|retain(?:ed)? documented|create and update|document(?:ed)? information required)\b/,
  );
  bump(
    "performance",
    3,
    /\b(monitoring(?:\s+and)?,?\s*measurement|performance evaluation|management review|analysis and evaluation|evaluate(?:\s+the)? (?:performance|effectiveness|compliance))\b/,
  );
  bump(
    "improvement",
    3,
    /\b(continual improvement|corrective action|nonconformity and corrective|incident(?:s)?(?:,| and) nonconformit|opportunity for improvement that leads to corrective)\b/,
  );
  bump(
    "operations",
    3,
    /\b(operational planning and control|operational control|production and service|externally provided|emergency preparedness|competence of persons doing work)\b/,
  );
  bump(
    "implementation",
    2,
    /\b(implement(?:s|ing|ation)?|establish(?:es|ing)? the|how (?:should|does|can) (?:the )?(?:organization|process owner|team)\b)/,
  );
  bump(
    "fundamentals",
    2,
    /\b(purpose of (?:the |this )?standard|terminology|definition of|annex sl|high-level structure|what (?:does|is) iso)\b/,
  );
  bump(
    "decision_making",
    1,
    /\b(most appropriate (?:next )?step|which (?:response|approach|action) best|should (?:management|the organization) (?:do|decide))\b/,
  );
  bump(
    "auditing",
    2,
    /\b(internal audit|audit programme|audit evidence|audit finding|conformity assessment)\b/,
  );

  // Soft scenario actor cues (secondary — never alone decisive via clause id)
  if (
    /\bprocess owner|operator|warehouse|maintenance team|workers who\b/i.test(
      blob,
    )
  ) {
    scores.operations += 1;
  }
  if (/\bquality manager reviews monthly|kpi|indicator\b/i.test(blob)) {
    scores.performance += 1;
  }

  const ranked = (Object.keys(scores) as MasteryCompetencyDomain[])
    .map((d) => ({ d, s: scores[d] }))
    .sort((a, b) => b.s - a.s);
  const best = ranked[0];
  const second = ranked[1];
  const ai = normalizeCompetencyDomain(aiDomain);

  // Strong content signal
  if (best.s >= 3 && (!second || best.s > second.s)) {
    // AI may refine among close peers only when content is tied-ish
    if (ai && ai !== best.d && second && second.s === best.s && ai === second.d) {
      return ai;
    }
    return best.d;
  }

  // Weak/tied content — prefer valid AI label when present
  if (ai) return ai;
  if (best.s > 0) return best.d;
  return "decision_making";
};

/**
 * Resolve authoritative domain for publish / statistics:
 * content inference overrides mismatched AI labels.
 */
export const resolveCompetencyDomain = (params: {
  question: string;
  explanation?: string;
  options?:
    | Array<{ label?: string; text?: string } | string>
    | Record<string, string>;
  aiDomain?: string | null;
}): MasteryCompetencyDomain =>
  inferCompetencyDomainFromContent(
    params.question,
    params.explanation,
    params.options,
    params.aiDomain,
  );

/**
 * Detect questions that primarily assess auditing / NC classification rather
 * than broader standard competency (implementation, risk, leadership, etc.).
 */
export const looksLikeAuditDomainQuestion = (
  question: string,
  options?: Array<{ label?: string; text?: string } | string> | Record<
    string,
    string
  >,
): boolean => {
  const q = String(question || "");
  const optionTexts = normalizeOptionTexts(options);
  const blob = `${q}\n${optionTexts.join("\n")}`.toLowerCase();

  // Classic "which audit conclusion / finding" stems (client screenshot pattern)
  if (
    /\b(?:which|what)\s+audit\s+(?:conclusion|finding|nonconformit(?:y|ies))\b/i.test(
      q,
    )
  ) {
    return true;
  }
  if (
    /\b(?:which|what)\s+(?:minor|major)\s+nonconformit(?:y|ies)\b/i.test(q)
  ) {
    return true;
  }
  if (/\baudit conclusion\b|\bmost appropriate audit\b/i.test(q)) return true;

  // Stem framed as auditor / internal audit assessment
  if (
    /\b(?:during|in|for)\s+(?:an?\s+)?(?:internal\s+)?audit\b/i.test(q) ||
    /\bas an (?:internal |lead )?auditor\b/i.test(q) ||
    /\baudit (?:team|evidence|finding|report|programme|program)\b/i.test(q)
  ) {
    return true;
  }

  // Options that are the classic NC grading taxonomy
  const hasMinor = /\bminor\s+nonconformit/i.test(blob);
  const hasMajor = /\bmajor\s+nonconformit/i.test(blob);
  const hasConformity = /\bconformit(?:y|ies)\b/i.test(blob);
  const hasOfi =
    /\bopportunity(?:y|ies)?\s+for\s+improvement\b|\b\bofi\b/i.test(blob);
  if ((hasMinor && hasMajor) || (hasMinor && hasConformity && hasOfi)) {
    return true;
  }

  // Heavy audit lexicon in stem without broader implementation framing
  const auditHits = (
    q.match(
      /\b(?:auditor|auditing|audit evidence|audit finding|nonconformit(?:y|ies)|conformity assessment|surveillance audit)\b/gi,
    ) || []
  ).length;
  if (auditHits >= 2) return true;

  return false;
};

const normalizeOptionTexts = (
  options?:
    | Array<{ label?: string; text?: string } | string>
    | Record<string, string>,
): string[] => {
  if (!options) return [];
  if (Array.isArray(options)) {
    return options.map((o) =>
      typeof o === "string" ? o : String(o?.text || ""),
    );
  }
  return Object.values(options).map((v) => String(v || ""));
};

/** Prompt block: competency domain mix + anti-audit-dominance + distractor quality. */
export const buildCompetencyDomainPromptBlock = (
  maxAuditRatio = MASTERY_MAX_AUDIT_RATIO,
  minAuditRatio = MASTERY_MIN_AUDIT_RATIO,
): string => {
  const auditMaxPct = Math.round(maxAuditRatio * 100);
  const auditMinPct = Math.round(minAuditRatio * 100);
  const lines = MASTERY_COMPETENCY_DOMAINS.map(
    (id) => `- ${id}: ${MASTERY_COMPETENCY_DOMAIN_GUIDANCE[id]}`,
  );
  return [
    "COMPETENCY DOMAINS (professional practice areas — assign competency_domain on every question):",
    "The Mastery Lab assesses comprehensive ISO competency — NOT primarily auditing skill.",
    `DISTRIBUTION (HARD for a typical ~30-question exam): cover multiple domains below. Include approximately ${auditMinPct}–${auditMaxPct}% auditing-domain items when the selected standard supports internal audit / performance evaluation clauses — not zero, and not a majority. Unless the profile is explicitly auditor-only, auditing MUST stay within that band.`,
    "Prefer a balanced mix across: fundamentals, implementation, leadership, risk, operations, context, planning, documentation, performance, improvement, and decision_making.",
    "UNDERREPRESENTED DOMAINS (intentionally include several items): performance (monitoring, measurement, analysis, management review), planning (objectives, planning of changes), and improvement (corrective action, continual improvement). Do not force these when the cited standard genuinely lacks the topic.",
    "Assign competency_domain from the REQUIREMENT MEANING and scenario intent — never from the clause number alone (e.g. clause 4.x is not automatically 'context' if the stem assesses risk treatment).",
    "Do NOT generate an exam where most stems ask for an audit conclusion, minor/major nonconformity grading, or auditor-only judgments — but DO include a modest number of legitimate audit-methodology / evidence-evaluation items when applicable.",
    "SCENARIO MIX: Use a blend of (a) direct knowledge/interpretative probes and (b) short applied professional scenarios (process owner, risk treatment, operational control, monitoring, improvement). Applied scenarios should assess how requirements are implemented — not only how an auditor would classify a finding.",
    "DISTRACTOR QUALITY (HARD mandatory):",
    "- All four options A–D must be professionally written, plausible, and similar in length/structure/terminology.",
    "- Distractors must reflect realistic misunderstandings, incomplete implementation, or incorrect interpretations — never absurd, irrelevant, or obviously wrong options.",
    "- The correct answer must require genuine standard understanding; do not make it longer, more detailed, or more sophisticated than the distractors.",
    "- Avoid wording patterns that enable guessing (e.g. absolute never/always traps, 'all of the above' / 'none of the above' unless truly justified).",
    "- Vary the correct_answer letter across the exam; do not cluster most answers under the same option (server also shuffles positions).",
    "- Do not repeat the same option structure or NC-grading taxonomy across many questions.",
    "TECHNICAL ACCURACY: Ground every item in the cited ISO edition/clause from library sources. Do not invent requirements. Difficulty comes from reasoning and application, not confusing wording.",
    ...lines,
  ].join("\n");
};
