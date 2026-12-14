import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isValidGuestId, pickGuestId } from "./guestIdentity";
import { shouldRefundMeteredCall } from "./guestUsageCookie";

describe("guest identity", () => {
  const cookie = "guest_cookie1234";
  const header = "guest_header1234";

  it("keeps the httpOnly cookie when it disagrees with localStorage", () => {
    const picked = pickGuestId(cookie, header);
    assert.equal(picked.guestId, cookie);
    assert.equal(picked.created, false);
  });

  it("uses the client header when no cookie exists (reopen / first visit)", () => {
    const picked = pickGuestId(undefined, header);
    assert.equal(picked.guestId, header);
    assert.equal(picked.created, false);
  });

  it("does not mint a new id for a valid returning guest", () => {
    assert.equal(isValidGuestId(header), true);
    assert.equal(pickGuestId(null, header).created, false);
  });

  it("mints only when both cookie and header are missing", () => {
    const picked = pickGuestId("nope", "guest_short");
    assert.equal(picked.created, true);
    assert.match(picked.guestId, /^guest_[a-zA-Z0-9_-]{8,64}$/);
  });

  it("refunds failed calls but keeps a real 429 exhaustion", () => {
    assert.equal(shouldRefundMeteredCall(500), true);
    assert.equal(shouldRefundMeteredCall(502), true);
    assert.equal(shouldRefundMeteredCall(200), false);
    assert.equal(shouldRefundMeteredCall(429), false);
  });
});
