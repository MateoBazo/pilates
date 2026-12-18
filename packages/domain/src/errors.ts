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

export class DomainError extends Error {
  readonly code: DomainErrorCode

  constructor(code: DomainErrorCode, message: string) {
    super(message)
    this.name = 'DomainError'
    this.code = code
  }
}
