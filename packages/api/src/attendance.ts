import { findBooking, findSession } from '@pilates/db'
import { type Actor, type BookingStatus, DomainError, requirePermission, transition } from '@pilates/domain'
import type { Deps } from './booking'

export interface MarkAttendanceInput {
  actor: Actor
  bookingId: string
  /** true = asistió, false = no vino. */
  attended: boolean
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Marca si la persona asistió o no vino. Equipo con `attendance:mark` (coach, recepción, admin, owner).
 * Solo desde la hora de inicio de la clase. Marcar lo mismo dos veces es inofensivo (doble clic); marcar lo
 * contrario corrige un error. Asistió y no vino consumen igual el crédito, así que no se mueve el libro.
 * Solo toca la reserva (lock propio): no hay ciclo con cancelar (cliente → reserva) ni con cancelar la clase.
 */
export async function markAttendance(
  deps: Deps,
  input: MarkAttendanceInput,
): Promise<{ status: 'attended' | 'no_show'; changed: boolean }> {
  requirePermission(input.actor, 'attendance:mark')
  if (!UUID.test(input.bookingId)) throw new DomainError('BOOKING_NOT_FOUND', 'Reserva no encontrada')
  const target: BookingStatus = input.attended ? 'attended' : 'no_show'

  return deps.sql.begin(async (tx) => {
    const booking = await findBooking(tx, input.bookingId, true)
    if (!booking) throw new DomainError('BOOKING_NOT_FOUND', 'Reserva no encontrada')
    const session = await findSession(tx, booking.sessionId)
    if (!session) throw new DomainError('SESSION_NOT_FOUND', 'Clase no encontrada')
    const now = deps.clock.now()
    if (now < session.startsAt) {
      throw new DomainError('ATTENDANCE_TOO_EARLY', 'La clase todavía no empezó')
    }
    if (booking.status === target) return { status: input.attended ? 'attended' : 'no_show', changed: false }

    transition(booking.status as BookingStatus, input.attended ? 'attend' : 'mark_no_show')
    await tx`update booking set status = ${target}, updated_at = now(),
               attendance_marked_by = ${input.actor.userId}, attendance_marked_at = ${now}
             where id = ${booking.id}`
    return { status: input.attended ? 'attended' : 'no_show', changed: true }
  })
}
