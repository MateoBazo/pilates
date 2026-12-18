import { DomainError } from '../errors'

export const bookingStatuses = ['held', 'confirmed', 'attended', 'no_show', 'cancelled', 'expired'] as const
export type BookingStatus = (typeof bookingStatuses)[number]

export type BookingEvent = 'confirm' | 'attend' | 'mark_no_show' | 'cancel' | 'expire'

/**
 * Única fuente de verdad de las transiciones (STANDARDS §5.4).
 *
 *   held ──► confirmed ──► attended
 *     │         ├────────► no_show  (attended ⇄ no_show: corrección de una marca)
 *     │         └────────► cancelled
 *     ├──► cancelled
 *     └──► expired
 */
const transitions: Record<BookingStatus, Partial<Record<BookingEvent, BookingStatus>>> = {
  held: { confirm: 'confirmed', cancel: 'cancelled', expire: 'expired' },
  confirmed: { attend: 'attended', mark_no_show: 'no_show', cancel: 'cancelled' },
  // Corregir un error de marca (tocó «no vino» por equivocación): pasan de uno al otro. El crédito ya se
  // consumió al reservar en ambos casos, así que corregir no mueve créditos.
  attended: { mark_no_show: 'no_show' },
  no_show: { attend: 'attended' },
  cancelled: {},
  expired: {},
}

export function canTransition(from: BookingStatus, event: BookingEvent): boolean {
  return transitions[from][event] !== undefined
}

export function transition(from: BookingStatus, event: BookingEvent): BookingStatus {
  const to = transitions[from][event]
  if (to === undefined) {
    throw new DomainError(
      'BOOKING_INVALID_TRANSITION',
      `No se puede aplicar "${event}" a una reserva "${from}"`,
    )
  }
  return to
}

/**
 * Estados que ocupan la camilla. Deben coincidir con el predicado de los índices únicos
 * parciales de la base de datos (migración 0001); un test de integración lo comprueba.
 */
export const seatOccupyingStatuses = ['held', 'confirmed', 'attended', 'no_show'] as const

export function occupiesSeat(status: BookingStatus): boolean {
  return (seatOccupyingStatuses as readonly string[]).includes(status)
}
