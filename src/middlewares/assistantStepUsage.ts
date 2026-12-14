import { Request, Response, NextFunction, RequestHandler } from "express";
import {
  checkAssistantStepAccess,
  AssistantStepLimitError,
} from "../helpars/checkAssistantSteps";
import {
  setGuestIdCookie,
  shouldRefundMeteredCall,
} from "../helpars/guestUsageCookie";
import prisma from "../shared/prisma";

/**
 * Freemium Feature 4 — gate qualifying ISO Navigator / Audit Lens / Benchmark AI steps.
 * Must run before expensive AI handlers. Separate from the rolling daily ApiUsage quota.
 */
export const assistantStepUsage = (): RequestHandler => {
  return async (
    req: Request & { user?: any; assistantStepUsage?: unknown },
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const userId = req.user?.id;
      const { guestId, usageId, usage } = await checkAssistantStepAccess(
        req,
        userId,
      );

      if (!userId && guestId) {
        setGuestIdCookie(res, guestId);
      }

      if (usage) {
        (req as any).assistantStepUsage = usage;
        res.setHeader("X-Assistant-Steps-Limit", String(usage.limit));
        res.setHeader("X-Assistant-Steps-Used", String(usage.used));
        res.setHeader("X-Assistant-Steps-Remaining", String(usage.remaining));
      }

      if (usageId) {
        res.on("finish", () => {
          if (!shouldRefundMeteredCall(res.statusCode)) return;
          void prisma.apiUsage
            .updateMany({
              where: { id: usageId, assistantStepCount: { gt: 0 } },
              data: { assistantStepCount: { decrement: 1 } },
            })
            .catch(() => undefined);
        });
      }

      next();
    } catch (error: any) {
      if (error instanceof AssistantStepLimitError) {
        return res.status(error.statusCode).json({
          success: false,
          code: error.code,
          message: error.message,
          requiresAuth: error.requiresAuth,
          requiresUpgrade: error.requiresUpgrade,
          usage: error.usage,
        });
      }

      return res.status(403).json({
        success: false,
        message: error?.message || "AI Assistant access denied",
      });
    }
  };
};
