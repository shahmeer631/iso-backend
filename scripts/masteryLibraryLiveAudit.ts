/**
 * Live Mastery exam generation via local API (real ISO Library attach path).
 * Uses unique guest IDs — creates guest exam sessions only; does not modify
 * existing user results, scores, or certificates.
 *
 * Run: npx ts-node --transpile-only scripts/masteryLibraryLiveAudit.ts
 */
import fs from "fs";
import path from "path";
import axios from "axios";
import dotenv from "dotenv";
import { randomUUID } from "crypto";

dotenv.config({ path: path.join(__dirname, "..", ".env") });

import {
  looksLikeAuditDomainQuestion,
  resolveCompetencyDomain,
  MASTERY_MAX_AUDIT_RATIO,
  MASTERY_MIN_AUDIT_RATIO,
} from "../src/app/modules/Quiz/masteryCompetencyDomains";
import { MASTERY_PROMPT_VERSION } from "../src/app/modules/Quiz/masteryCampaign";

const PORT = process.env.PORT || "5900";
const BASE = `http://127.0.0.1:${PORT}/api/v1`;
const OUT_DIR = path.join(__dirname, "..", ".tmp", "mastery-quality-audit");

const PROFILES = [
  {
    id: "live-construction-senior-bcm",
    industry: "Construction & Engineering",
    management_level: "Senior",
    department: "Business Continuity",
  },
  {
    id: "live-healthcare-entry-quality",
    industry: "Healthcare",
    management_level: "Entry",
    department: "Quality",
  },
  {
    id: "live-it-manager-infosec",
    industry: "Information Technology",
    management_level: "Manager",
    department: "Information Security",
  },
  {
    id: "live-manufacturing-intermediate-ops",
    industry: "Manufacturing",
    management_level: "Intermediate",
    department: "Operations",
  },
];

async function generate(profile: (typeof PROFILES)[0]) {
  const guestId = `quality-audit-${profile.id}-${randomUUID()}`;
  const res = await axios.post(
    `${BASE}/quiz/quiz-generate`,
    {
      context: {
        industry: profile.industry,
        management_level: profile.management_level,
        department: profile.department,
        novelty_seed: `${Date.now()}_${guestId}`,
        avoid_duplicate_questions: true,
        instruction:
          "Generate NEW clause-specific expert ISO knowledge questions for quality audit.",
      },
      num_questions: 12,
      difficulty: "expert",
      guestId,
    },
    {
      headers: { "x-guest-id": guestId },
      timeout: 1000 * 60 * 8,
    },
  );
  const data = res.data?.data || res.data || {};
  return { guestId, data };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const report: any = {
    generatedAt: new Date().toISOString(),
    sourceMode: "real_library_api",
    promptVersionExpected: MASTERY_PROMPT_VERSION,
    apiBase: BASE,
    minAuditRatio: MASTERY_MIN_AUDIT_RATIO,
    maxAuditRatio: MASTERY_MAX_AUDIT_RATIO,
    profiles: [] as any[],
    aggregate: {} as any,
  };

  const all: any[] = [];

  for (const profile of PROFILES) {
    console.log(`\n=== LIVE ${profile.id} ===`);
    try {
      const { guestId, data } = await generate(profile);
      const questions = data.questions || [];
      const meta = data.metadata || {};
      const reviewed = questions.map((q: any) => {
        const opts = q.options
          ? Array.isArray(q.options)
            ? q.options
            : Object.entries(q.options).map(([label, text]) => ({
                label,
                text: String(text),
              }))
          : [];
        const domain = resolveCompetencyDomain({
          question: q.question,
          explanation: q.explanation,
          options: opts,
          aiDomain: q.competency_domain,
        });
        const audit =
          domain === "auditing" ||
          looksLikeAuditDomainQuestion(q.question, opts);
        return {
          question: q.question,
          standard: q.standard,
          version: q.version,
          clause: q.clause,
          competency_domain_ai: q.competency_domain,
          competency_domain_resolved: domain,
          correct_answer: q.correct_answer,
          audit,
          source_document: q.source_document,
        };
      });

      const domainCounts: Record<string, number> = {};
      const letters: Record<string, number> = {};
      for (const r of reviewed) {
        domainCounts[r.competency_domain_resolved] =
          (domainCounts[r.competency_domain_resolved] || 0) + 1;
        const a = String(r.correct_answer || "").toUpperCase();
        if (a) letters[a] = (letters[a] || 0) + 1;
      }
      const auditCount = reviewed.filter((r: any) => r.audit).length;
      const editions = Array.from(
        new Set(
          reviewed
            .map((r: any) => `${r.standard || ""} ${r.version || ""}`.trim())
            .filter(Boolean),
        ),
      );

      const profileReport = {
        id: profile.id,
        guestId,
        ...profile,
        promptVersion: meta.promptVersion || data.promptVersion,
        served_from: data.served_from || meta.served_from,
        sourceDocuments: meta.sourceDocuments || data.sourceDocuments,
        questionCount: reviewed.length,
        domainCounts,
        answerLetters: letters,
        auditCount,
        auditPct: reviewed.length
          ? Math.round((auditCount / reviewed.length) * 1000) / 10
          : 0,
        editions,
        questions: reviewed,
      };
      report.profiles.push(profileReport);
      all.push(...reviewed);
      fs.writeFileSync(
        path.join(OUT_DIR, `${profile.id}.json`),
        JSON.stringify(profileReport, null, 2),
      );
      console.log(
        `OK n=${reviewed.length} audit=${auditCount} letters=${JSON.stringify(letters)} served=${profileReport.served_from || "?"} prompt=${profileReport.promptVersion || "?"}`,
      );
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.response?.data ||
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
  const letters: Record<string, number> = {};
  for (const r of all) {
    domainCounts[r.competency_domain_resolved] =
      (domainCounts[r.competency_domain_resolved] || 0) + 1;
    const a = String(r.correct_answer || "").toUpperCase();
    if (a) letters[a] = (letters[a] || 0) + 1;
  }
  const auditTotal = all.filter((r) => r.audit).length;
  report.aggregate = {
    totalReviewed: all.length,
    domainCounts,
    answerLetterCounts: letters,
    auditCount: auditTotal,
    auditPct: all.length
      ? Math.round((auditTotal / all.length) * 1000) / 10
      : 0,
  };

  fs.writeFileSync(
    path.join(OUT_DIR, "report-live-library.json"),
    JSON.stringify(report, null, 2),
  );
  console.log("\n=== LIVE AGGREGATE ===");
  console.log(JSON.stringify(report.aggregate, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
