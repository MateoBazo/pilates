/** Reglas puras de acceso por código (OTP) y sesión. El hashing y el azar viven en `api`. */
export interface AuthPolicy {
  /** Largo del código. 8 dígitos = 100 millones de combinaciones. */
  readonly otpDigits: number
  readonly otpTtlMinutes: number
  readonly otpMaxAttempts: number
  /** Máximo de códigos pedidos por email dentro de la ventana. */
  readonly otpRequestsPerWindow: number
  readonly otpRateWindowMinutes: number
  /**
   * Presupuesto ACUMULADO de intentos fallidos por email, entre todos sus códigos, en una hora.
   * Sin esto, pedir un código nuevo reiniciaría los 5 intentos y la fuerza bruta lenta sería viable.
   */
  readonly emailFailuresPerHour: number
  /** Pedidos de código por IP dentro de la ventana de `otpRateWindowMinutes`. */
  readonly ipRequestsPerWindow: number
  /** Verificaciones fallidas por IP en una hora (frena a quien prueba códigos contra muchos emails). */
  readonly ipFailuresPerHour: number
  readonly sessionTtlDays: number
}

export const defaultAuthPolicy: AuthPolicy = {
  otpDigits: 8,
  otpTtlMinutes: 10,
  otpMaxAttempts: 5,
  otpRequestsPerWindow: 5,
  otpRateWindowMinutes: 15,
  emailFailuresPerHour: 10,
  ipRequestsPerWindow: 20,
  ipFailuresPerHour: 20,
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

export const HOUR_MS = 3_600_000

export function failureWindowStart(now: Date): Date {
  return new Date(now.getTime() - HOUR_MS)
}

/** ¿Se agotó el presupuesto de fallos de este email? Si sí, ni el código correcto se evalúa. */
export function isEmailFailureBudgetSpent(failuresLastHour: number, policy: AuthPolicy): boolean {
  return failuresLastHour >= policy.emailFailuresPerHour
}

export function isIpFailureBudgetSpent(failuresLastHour: number, policy: AuthPolicy): boolean {
  return failuresLastHour >= policy.ipFailuresPerHour
}

export function isIpRateLimited(requestsInWindow: number, policy: AuthPolicy): boolean {
  return requestsInWindow >= policy.ipRequestsPerWindow
}

/** Forma que debe tener un código para que valga la pena compararlo (evita trabajo con basura). */
export function isWellFormedCode(code: string, policy: AuthPolicy): boolean {
  return new RegExp(`^\\d{${policy.otpDigits}}$`).test(code)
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
