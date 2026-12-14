import crypto from "crypto";

/** Anonymous freemium id. Shared by daily API quota and assistant steps. */
export const GUEST_ID_RE = /^guest_[a-zA-Z0-9_-]{8,64}$/;

export function isValidGuestId(value?: string | null): value is string {
  return typeof value === "string" && GUEST_ID_RE.test(value.trim());
}

export function createGuestId(): string {
  return `guest_${crypto.randomBytes(16).toString("hex")}`;
}

/**
 * Cookie wins when it is valid so clearing localStorage cannot reset quota.
 * Otherwise the client header is used. A new id is minted only when neither exists.
 */
export function pickGuestId(
  cookie?: string | null,
  header?: string | null,
): { guestId: string; created: boolean } {
  if (isValidGuestId(cookie)) {
    return { guestId: cookie.trim(), created: false };
  }
  if (isValidGuestId(header)) {
    return { guestId: header.trim(), created: false };
  }
  return { guestId: createGuestId(), created: true };
}

export function readGuestHeader(
  header: string | string[] | undefined,
): string | null {
  const value = Array.isArray(header) ? header[0] : header;
  return isValidGuestId(value) ? value.trim() : null;
}
