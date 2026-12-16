import httpStatus from "http-status";
import catchAsync from "../../../shared/catchAsync";
import sendResponse from "../../../shared/sendResponse";
import { AIAssistantService } from "./aiassistant.service";
import ApiError from "../../../errors/ApiErrors";
import prisma from "../../../shared/prisma";
import {
  applyRequestLocaleToBody,
  resolveContentRequestLocale,
} from "../../../helpars/locales";

/** Attach header-derived locale when body has no explicit language/locale. */
function withRequestLocale<T extends Record<string, unknown>>(req: {
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}, body: T) {
  return applyRequestLocaleToBody(req, body || ({} as T));
}

const generateISO = catchAsync(async (req, res) => {
  const userId = req.user?.id;

  const result = await AIAssistantService.generateISO(
    withRequestLocale(req, (req.body || {}) as Record<string, unknown>),
  );

  // Phase 3 — only after validated Navigator content returned
  if (userId) {
    const { XpService } = await import("../Gamification/xp.service");
    await XpService.awardAiNavigator(userId);
  }

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "ISO generated successfully",
    data: result,
  });
});

const simpleChat = catchAsync(async (req, res) => {
  const userId = req.user?.id;
  const result = await AIAssistantService.simpleChat(
    userId,
    withRequestLocale(req, (req.body || {}) as Record<string, unknown>),
  );

  // Phase 3 — Universal Ask / grounded navigator chat only (daily or per-message caps in service)
  if (userId && result?.grounded === true) {
    const { XpService } = await import("../Gamification/xp.service");
    if (result.purpose === "universal_ask") {
      await XpService.awardUniversalAsk(userId);
    }
  }

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Chat response",
    data: result,
  });
});

const chat = catchAsync(async (req, res) => {
  const userId = req.user?.id;

  const payload = {
    ...withRequestLocale(req, (req.body || {}) as Record<string, unknown>),
    file: req.file,
  };

  const result = await AIAssistantService.chat(userId, payload);

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Chat response",
    data: result,
  });
});

const generateFlashcards = catchAsync(async (req, res) => {
  const userId = req.user?.id;

  const payload = {
    ...withRequestLocale(req, (req.body || {}) as Record<string, unknown>),
    file: req.file,
  };

  const result = await AIAssistantService.generateFlashcards(userId, payload);

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Flashcards generated successfully",
    data: result,
  });
});

const getChatSessions = catchAsync(async (req, res) => {
  const userId = req.user?.id;

  if (!userId) {
    throw new ApiError(401, "Unauthorized");
  }

  const purpose =
    typeof req.query?.purpose === "string" ? req.query.purpose : undefined;
  const result = await AIAssistantService.getChatSessions(userId, purpose);

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Chat sessions fetched successfully",
    data: result,
  });
});

const getChatHistory = catchAsync(async (req, res) => {
  const userId = req.user?.id;
  const { sessionId } = req.params;

  if (!userId) {
    throw new ApiError(401, "Unauthorized");
  }

  // 🔥 OPTIONAL SECURITY (recommended)
  const session = await prisma.chatSession.findUnique({
    where: { id: sessionId },
  });

  if (!session || session.userId !== userId) {
    throw new ApiError(403, "Forbidden");
  }

  const result = await AIAssistantService.getChatHistory(sessionId);

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Chat history fetched successfully",
    data: result,
  });
});

const getSessionsByISO = catchAsync(async (req, res) => {
  const userId = req.user?.id;
  const { isoStandardId } = req.params;
  const locale = resolveContentRequestLocale(req);

  const result = await AIAssistantService.getSessionsByISO(
    userId,
    isoStandardId,
    locale,
  );

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "ISO based sessions fetched",
    data: result,
  });
});

// 🔥 AUDIT CONTEXT
const getAuditContext = catchAsync(async (req, res) => {
  const userId = req.user?.id;

  const result = await AIAssistantService.getAuditContext(
    withRequestLocale(req, (req.body || {}) as Record<string, unknown>),
  );

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Audit context generated successfully",
    data: result,
  });
});

// 🔥 AUDIT STEP
const getAuditStep = catchAsync(async (req, res) => {
  const userId = req.user?.id;

  const result = await AIAssistantService.getAuditStep(
    withRequestLocale(req, (req.body || {}) as Record<string, unknown>),
  );

  if (userId) {
    // Only the server-validated step on the successful result may mint XP —
    // never raw client body identifiers alone.
    const { resolveAuthoritativeAuditStep } = await import(
      "../Gamification/xp.integrity"
    );
    const step = resolveAuthoritativeAuditStep(result?.stepNumber);
    if (step != null) {
      const { XpService } = await import("../Gamification/xp.service");
      await XpService.awardAiAuditStep(userId, step);
    }
  }

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Audit step generated successfully",
    data: result,
  });
});

const analyzeBenchmarkFile = catchAsync(async (req, res) => {
  const userId = req.user?.id;

  const result = await AIAssistantService.analyzeBenchmarkFile(
    req.file,
    withRequestLocale(req, (req.body || {}) as Record<string, unknown>),
  );

  if (userId) {
    const { XpService } = await import("../Gamification/xp.service");
    await XpService.awardAiBenchmark(userId);
  }

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "File analyzed",
    data: result,
  });
});

const analyzeBenchmarkText = catchAsync(async (req, res) => {
  const userId = req.user?.id;

  const result = await AIAssistantService.analyzeBenchmarkText(
    withRequestLocale(req, (req.body || {}) as Record<string, unknown>),
  );

  if (userId) {
    const { XpService } = await import("../Gamification/xp.service");
    await XpService.awardAiBenchmark(userId);
  }

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Text analyzed",
    data: result,
  });
});

// 🔥 CONTEXT GENERATOR
const generateContext = catchAsync(async (req, res) => {
  const userId = req.user?.id;

  const result = await AIAssistantService.generateContext(
    withRequestLocale(req, (req.body || {}) as Record<string, unknown>),
  );

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Context generated successfully",
    data: result,
  });
});

// 🔥 ISO SUGGESTIONS
const getISOSuggestions = catchAsync(async (req, res) => {
  const userId = req.user?.id;

  const result = await AIAssistantService.getISOSuggestions(
    withRequestLocale(req, (req.body || {}) as Record<string, unknown>),
  );

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "ISO suggestions fetched successfully",
    data: result,
  });
});

/** IMS Documents & Records inventory (source-grounded). */
const getNavigatorImsDocuments = catchAsync(async (req, res) => {
  const result = await AIAssistantService.getNavigatorImsDocuments(
    withRequestLocale(req, (req.body || {}) as Record<string, unknown>),
  );

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "IMS documented information inventory fetched successfully",
    data: result,
  });
});

const getBenchmarkAISuggestions = catchAsync(async (req, res) => {
  const result = await AIAssistantService.getBenchmarkAISuggestions(
    withRequestLocale(req, (req.body || {}) as Record<string, unknown>),
    req.file,
  );

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "ISO suggestions fetched successfully",
    data: result,
  });
});

const generateFollowup = catchAsync(async (req, res) => {
  const result = await AIAssistantService.generateFollowup(
    withRequestLocale(req, (req.body || {}) as Record<string, unknown>),
  );

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Followup generated successfully",
    data: result,
  });
});

const warmLibraryIsoPdf = catchAsync(async (req, res) => {
  const isoStandardId = String(
    req.body?.isoStandardId || req.params?.isoStandardId || "",
  ).trim();
  const result = await AIAssistantService.warmLibraryIsoPdf(isoStandardId);

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: result.warmed ? "ISO PDF warmed" : "ISO PDF warm skipped",
    data: result,
  });
});

export const AIAssistantController = {
  generateISO,
  simpleChat,
  chat,
  generateFlashcards,
  warmLibraryIsoPdf,
  getChatSessions,
  getChatHistory,
  getSessionsByISO,
  getAuditContext,
  getAuditStep,
  analyzeBenchmarkFile,
  analyzeBenchmarkText,
  generateContext,
  getISOSuggestions,
  getNavigatorImsDocuments,
  getBenchmarkAISuggestions,
  generateFollowup,
};
