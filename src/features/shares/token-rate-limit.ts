// One per-IP budget of failed token lookups, shared by the share page and the
// ws upgrade. Only failures spend it and only failures are refused, so a live
// link always opens, even from an IP that someone else spent. It only slows
// guessing, which 256-bit tokens make hopeless anyway.

import { clientIpKey } from "@/lib/client-ip"
import { processSingleton } from "@/lib/process-singleton"
import { createRateLimiter } from "@/lib/rate-limit"

export const FAILED_TOKEN_LOOKUPS_PER_MINUTE = 60

type TokenRequest = { headers: Headers; socketIp?: string | null }

const limiter = processSingleton("share-token-rate-limit", () =>
  createRateLimiter({
    limit: FAILED_TOKEN_LOOKUPS_PER_MINUTE,
    windowMs: 60_000,
  }),
)

// Tokens each IP failed on in the last minute, apart from the budget: a link
// this IP has not tried yet must still be looked up.
const failedTokens = processSingleton("share-failed-tokens", () =>
  createRateLimiter({ limit: 1, windowMs: 60_000 }),
)

// Cut past a real token's length, so long junk can't fill the memory.
const failedTokenKey = (request: TokenRequest, token: string) =>
  `${clientIpKey(request)} ${token.slice(0, 80)}`

export function rememberFailedToken(
  request: TokenRequest,
  token: string,
  now: number = Date.now(),
) {
  failedTokens.allow(failedTokenKey(request, token), now)
}

/**
 * True when this IP has spent its budget and is asking again for a token it
 * already failed on. Such a request is refused without a lookup.
 */
export const isRepeatedFailure = (
  request: TokenRequest,
  token: string,
  now: number = Date.now(),
): boolean =>
  limiter.exhausted(clientIpKey(request), now) &&
  failedTokens.exhausted(failedTokenKey(request, token), now)

/** Call after a lookup fails. False once the budget is spent: refuse it. */
export function spendFailedTokenLookup(
  request: TokenRequest,
  now: number = Date.now(),
): boolean {
  return limiter.allow(clientIpKey(request), now)
}
