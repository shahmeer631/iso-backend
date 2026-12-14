import { Request, Response, NextFunction, RequestHandler } from "express";
import {
  checkApiAccess,
  DailyApiLimitError,
  DAILY_LIMIT_CODE,
} from "../helpars/checkApiAccess";
import {
  setGuestIdCookie,
  shouldRefundMeteredCall,
} from "../helpars/guestUsageCookie";
import prisma from "../shared/prisma";

export const apiUsage = (feature?: string): RequestHandler => {
  return async (
    req: Request & { user?: any; apiUsage?: unknown },
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const userId = req.user?.id;

      const { guestId, usageId, usage } = await checkApiAccess(
        req,
        userId,
        feature,
      );

      if (!userId && guestId) {
        setGuestIdCookie(res, guestId);
      }

      if (usage) {
        (req as any).apiUsage = usage;
        res.setHeader("X-Api-Usage-Limit", String(usage.limit));
        res.setHeader("X-Api-Usage-Used", String(usage.used));
        res.setHeader("X-Api-Usage-Remaining", String(usage.remaining));
        if (usage.resetsAt) {
          res.setHeader("X-Api-Usage-Resets-At", usage.resetsAt);
        }
      }

      if (usageId) {
        res.on("finish", () => {
          if (!shouldRefundMeteredCall(res.statusCode)) return;
          void prisma.apiUsage
            .updateMany({
              where: { id: usageId, count: { gt: 0 } },
              data: { count: { decrement: 1 } },
            })
            .catch(() => undefined);
        });
      }

      next();
    } catch (error: any) {
      if (error instanceof DailyApiLimitError) {
        return res.status(429).json({
          success: false,
          code: error.code || DAILY_LIMIT_CODE,
          message: error.message,
          requiresAuth: error.requiresAuth,
          requiresUpgrade: error.requiresUpgrade,
          usage: error.usage,
        });
      }

      return res.status(403).json({
        success: false,
        message: error?.message || "API access denied",
      });
    }
  };
};
