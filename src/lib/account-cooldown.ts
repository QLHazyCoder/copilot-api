/**
 * Temporary per-account cooldowns after upstream rate limiting (HTTP 429).
 *
 * When the Copilot upstream rate-limits one GitHub account, requests fail
 * over to another account in the pool and the limited account is put on
 * cooldown. The account selector skips accounts that are cooling down so
 * subsequent requests are routed to healthy accounts until the cooldown
 * expires.
 *
 * Cooldowns are advisory: if every candidate account is cooling down, the
 * selector still returns them so the request can surface the real upstream
 * error instead of failing locally.
 */

const DEFAULT_COOLDOWN_MS = 10 * 60 * 1000
const MAX_COOLDOWN_MS = 60 * 60 * 1000

const cooldownUntilByAccountId = new Map<string, number>()

function clampCooldownMs(ttlMs: number): number {
  if (!Number.isFinite(ttlMs) || ttlMs < 0) {
    return DEFAULT_COOLDOWN_MS
  }
  return Math.min(ttlMs, MAX_COOLDOWN_MS)
}

export function markAccountCooldown(
  accountId: string,
  options: {
    now?: number
    ttlMs?: number
  } = {},
): void {
  const now = options.now ?? Date.now()
  const until = now + clampCooldownMs(options.ttlMs ?? DEFAULT_COOLDOWN_MS)
  const existingUntil = cooldownUntilByAccountId.get(accountId) ?? 0

  // Keep the longest cooldown when the same account is limited repeatedly.
  if (until > existingUntil) {
    cooldownUntilByAccountId.set(accountId, until)
  }
}

export function isAccountCooling(
  accountId: string,
  now: number = Date.now(),
): boolean {
  const until = cooldownUntilByAccountId.get(accountId)
  if (until === undefined) {
    return false
  }

  if (until <= now) {
    cooldownUntilByAccountId.delete(accountId)
    return false
  }

  return true
}

/**
 * Resolve the cooldown duration for a rate-limited response.
 * Honors the Retry-After header when present, otherwise uses the default.
 */
export function resolveCooldownTtlMs(response: Response): number {
  const retryAfter = response.headers.get("retry-after")
  if (!retryAfter) {
    return DEFAULT_COOLDOWN_MS
  }

  const seconds = Number(retryAfter)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return clampCooldownMs(seconds * 1000)
  }

  const dateMs = Date.parse(retryAfter) - Date.now()
  if (Number.isFinite(dateMs) && dateMs > 0) {
    return clampCooldownMs(dateMs)
  }

  return DEFAULT_COOLDOWN_MS
}

export function clearAccountCooldowns(): void {
  cooldownUntilByAccountId.clear()
}
