import { Response } from "express";

export function setGuestIdCookie(res: Response, guestId: string) {
  res.cookie("guestId", guestId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 365 * 24 * 60 * 60 * 1000,
    path: "/",
  });
}

/** Failed metered calls must not keep the credit. 429 means the allowance was already gone. */
export function shouldRefundMeteredCall(statusCode: number): boolean {
  return statusCode >= 400 && statusCode !== 429;
}
