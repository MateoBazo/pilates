/** Errores de dominio con código estable (STANDARDS §9.3): la UI traduce el `code` a texto. */
export type DomainErrorCode =
  | 'BOOKING_INVALID_TRANSITION'
  | 'BOOKING_NOT_FOUND'
  | 'BOOKING_RESOURCE_TAKEN'
  | 'BOOKING_ALREADY_BOOKED'
  | 'BOOKING_SESSION_STARTED'
  | 'SESSION_NOT_FOUND'
  | 'CUSTOMER_NOT_FOUND'
  | 'CREDITS_INSUFFICIENT'
  | 'LEDGER_INVALID_ENTRY'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'POLICY_INVALID'
  | 'SCHEDULE_INVALID'
  | 'SCHEDULE_DUPLICATE'
  | 'SESSION_CANCELLED'
  | 'BOOKING_TOO_FAR'
  | 'AUTH_UNAUTHENTICATED'
  | 'AUTH_INVALID_CODE'
  | 'AUTH_CODE_LOCKED'
  | 'AUTH_RATE_LIMITED'
  | 'AUTH_CONSENT_REQUIRED'
  | 'AUTH_INVALID_CREDENTIALS'
  | 'AUTH_LOGIN_LOCKED'
  | 'AUTH_WEAK_PASSWORD'
  | 'AUTH_INVALID_INPUT'
  | 'ATTENDANCE_TOO_EARLY'
  | 'PAYMENT_INVALID'
  | 'PAYMENT_NOT_FOUND'
  | 'PAYMENT_ALREADY_VOIDED'
  | 'PAYMENT_CREDITS_USED'
  | 'FORBIDDEN'
  | 'USER_NOT_FOUND'

export class DomainError extends Error {
  readonly code: DomainErrorCode

  constructor(code: DomainErrorCode, message: string) {
    super(message)
    this.name = 'DomainError'
    this.code = code
  }
}
