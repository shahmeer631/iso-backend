import { Request, Response } from "express";
import catchAsync from "../../../shared/catchAsync";
import sendResponse from "../../../shared/sendResponse";
import httpStatus from "http-status";
import { getApiUsageStatus } from "../../../helpars/checkApiAccess";
import { setGuestIdCookie } from "../../../helpars/guestUsageCookie";

const getMyUsage = catchAsync(
  async (req: Request & { user?: { id?: string } }, res: Response) => {
    const status = await getApiUsageStatus(req, req.user?.id);

    if (!req.user?.id && status.guestId) {
      setGuestIdCookie(res, status.guestId);
    }

    sendResponse(res, {
      statusCode: httpStatus.OK,
      success: true,
      message: "API usage status retrieved",
      data: status,
    });
  },
);

export const ApiUsageController = {
  getMyUsage,
};
