import { DomainError } from '../errors'

export interface CancellationPolicy {
  /** Horas de anticipación mínimas para cancelar y recuperar el crédito. 0 = hasta el inicio. */
  readonly freeCancelHoursBefore: number
}

export type CancellationOutcome = 'refund' | 'forfeit'

const HOUR_MS = 3_600_000

export function assertValidPolicy(policy: CancellationPolicy): void {
  const h = policy.freeCancelHoursBefore
  if (!Number.isFinite(h) || h < 0) {
    throw new DomainError('POLICY_INVALID', `freeCancelHoursBefore inválido: ${h}`)
  }
}

/** No se puede reservar una clase que ya empezó. */
export function assertBookable(startsAt: Date, now: Date): void {
  if (now.getTime() >= startsAt.getTime()) {
    throw new DomainError('BOOKING_SESSION_STARTED', 'La clase ya empezó')
  }
}

/**
 * Cancelar con al menos `freeCancelHoursBefore` horas de anticipación devuelve el crédito
 * (el límite exacto cuenta como a tiempo). Después del inicio ya no se cancela: es no-show.
 */
export function cancellationOutcome(
  startsAt: Date,
  now: Date,
  policy: CancellationPolicy,
): CancellationOutcome {
  assertValidPolicy(policy)
  assertBookable(startsAt, now)
  const msBefore = startsAt.getTime() - now.getTime()
  return msBefore >= policy.freeCancelHoursBefore * HOUR_MS ? 'refund' : 'forfeit'
}

const DAY_MS = 86_400_000

/** Solo se puede reservar hasta `maxAdvanceDays` días hacia adelante (política del estudio). */
export function assertWithinAdvance(startsAt: Date, now: Date, maxAdvanceDays: number): void {
  if (!Number.isFinite(maxAdvanceDays) || maxAdvanceDays < 0) {
    throw new DomainError('POLICY_INVALID', `maxAdvanceBookingDays inválido: ${maxAdvanceDays}`)
  }
  if (startsAt.getTime() - now.getTime() > maxAdvanceDays * DAY_MS) {
    throw new DomainError(
      'BOOKING_TOO_FAR',
      `Solo se puede reservar con hasta ${maxAdvanceDays} días de anticipación`,
    )
  }
}
