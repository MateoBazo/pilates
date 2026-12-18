/** Reglas puras de acceso por código (OTP) y sesión. El hashing y el azar viven en `api`. */
export interface AuthPolicy {
  readonly otpTtlMinutes: number
  readonly otpMaxAttempts: number
  /** Máximo de códigos pedidos por email dentro de la ventana. */
  readonly otpRequestsPerWindow: number
  readonly otpRateWindowMinutes: number
  readonly sessionTtlDays: number
}

export const defaultAuthPolicy: AuthPolicy = {
  otpTtlMinutes: 10,
  otpMaxAttempts: 5,
  otpRequestsPerWindow: 5,
  otpRateWindowMinutes: 15,
  sessionTtlDays: 30,
}

export interface Challenge {
  readonly expiresAt: Date
  readonly attempts: number
  readonly consumedAt: Date | null
}

export type ChallengeState = 'usable' | 'consumed' | 'expired' | 'locked'

const MINUTE = 60_000
const DAY = 86_400_000

export function challengeExpiry(now: Date, policy: AuthPolicy): Date {
  return new Date(now.getTime() + policy.otpTtlMinutes * MINUTE)
}

/** Estado de un código. El orden importa: ya usado > vencido > bloqueado por intentos. */
export function challengeState(c: Challenge, now: Date, policy: AuthPolicy): ChallengeState {
  if (c.consumedAt !== null) return 'consumed'
  if (now.getTime() >= c.expiresAt.getTime()) return 'expired'
  if (c.attempts >= policy.otpMaxAttempts) return 'locked'
  return 'usable'
}

export function rateWindowStart(now: Date, policy: AuthPolicy): Date {
  return new Date(now.getTime() - policy.otpRateWindowMinutes * MINUTE)
}

export function isRateLimited(requestsInWindow: number, policy: AuthPolicy): boolean {
  return requestsInWindow >= policy.otpRequestsPerWindow
}

export function sessionExpiry(now: Date, policy: AuthPolicy): Date {
  return new Date(now.getTime() + policy.sessionTtlDays * DAY)
}

export interface SessionRecord {
  readonly expiresAt: Date
  readonly revokedAt: Date | null
}

export function isSessionActive(s: SessionRecord, now: Date): boolean {
  return s.revokedAt === null && now.getTime() < s.expiresAt.getTime()
}

/** Normaliza el email para comparar/guardar: sin espacios y en minúsculas. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase()
}

const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && emailRe.test(email)
}
