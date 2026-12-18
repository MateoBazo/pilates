import {
  enqueueOutbox,
  findBooking,
  findSession,
  insertBooking,
  insertLedgerEntry,
  loadBookingFacts,
  loadLedger,
  lockCustomer,
  lockSession,
  pgError,
  type Sql,
  setBookingStatus,
} from '@pilates/db'
import {
  type Actor,
  assertBookable,
  assertWithinAdvance,
  type CancellationPolicy,
  type Clock,
  cancellationOutcome,
  DomainError,
  planConsume,
  refundEntries,
  requireAccess,
  transition,
} from '@pilates/domain'

export interface Deps {
  sql: Sql
  clock: Clock
  /** Generador de ids (inyectable para tests). */
  newId?: () => string
}

const idOf = (deps: Deps) => deps.newId ?? (() => crypto.randomUUID())

export interface ReserveSeatInput {
  /** Quién pide la reserva (se verifica el permiso antes de tocar nada). */
  actor: Actor
  /** Clave de idempotencia (§5.6): repetirla devuelve la misma reserva sin duplicar nada. */
  idempotencyKey: string
  customerId: string
  sessionId: string
  resourceId: string
  /** Política del estudio: máximo de días hacia adelante que se puede reservar. Sin valor = sin límite. */
  maxAdvanceBookingDays?: number
}

export interface ReserveSeatResult {
  bookingId: string
  /** true si la petición ya se había procesado antes con esa clave. */
  replayed: boolean
}

/** Traduce violaciones de constraint a errores de dominio, por SQLSTATE y nombre (nunca por texto). */
function translateInsertBookingError(e: unknown): never {
  const { code, constraint_name } = pgError(e)
  if (code === '23505' && constraint_name === 'booking_resource_active_uq') {
    throw new DomainError('BOOKING_RESOURCE_TAKEN', 'Esa camilla ya fue tomada')
  }
  if (code === '23505' && constraint_name === 'booking_customer_active_uq') {
    throw new DomainError('BOOKING_ALREADY_BOOKED', 'Ya tienes una reserva en esta clase')
  }
  throw e
}

/**
 * Reserva una camilla usando un crédito. Todo ocurre en UNA transacción:
 * reserva + consumo de crédito + registro de idempotencia, o nada.
 */
export async function reserveSeat(deps: Deps, input: ReserveSeatInput): Promise<ReserveSeatResult> {
  // Autorización PRIMERO: un cliente solo reserva para sí; recepción/admin para cualquiera.
  requireAccess(input.actor, 'booking:create', input.customerId)
  const newId = idOf(deps)
  return deps.sql.begin(async (tx) => {
    // 0. Orden de locks (STANDARDS §5.6.1): SESIÓN → cliente → reserva. El lock compartido sobre la sesión
    //    deja reservar a muchos a la vez, pero hace que cancelar la clase espere a las reservas en curso
    //    (y que las siguientes la vean ya cancelada). Nunca al revés: provocaría deadlocks.
    const session = await lockSession(tx, input.sessionId, 'share')
    if (!session) throw new DomainError('SESSION_NOT_FOUND', 'Clase no encontrada')

    // 1. Serializar las operaciones de este cliente. El orden importa: la clave de idempotencia
    //    tiene una FK a customer (lock compartido sobre la fila); si se reclamara antes, dos peticiones
    //    del mismo cliente se bloquearían mutuamente al pedir el FOR UPDATE (deadlock 40P01).
    if (!(await lockCustomer(tx, input.customerId))) {
      throw new DomainError('CUSTOMER_NOT_FOUND', 'Cliente no encontrado')
    }

    // 2. Idempotencia (§5.6): reclamar la clave. Si ya existe, devolver el resultado anterior.
    const claimed = await tx`
      insert into idempotency_key (key, customer_id) values (${input.idempotencyKey}, ${input.customerId})
      on conflict (key) do nothing returning key`
    if (claimed.length === 0) {
      const [prev] = await tx<{ customer_id: string; result: { bookingId: string } | null }[]>`
        select customer_id, result from idempotency_key where key = ${input.idempotencyKey}`
      if (!prev || prev.customer_id !== input.customerId || prev.result === null) {
        throw new DomainError(
          'IDEMPOTENCY_KEY_REUSED',
          'La clave de idempotencia ya se usó para otra operación',
        )
      }
      return { bookingId: prev.result.bookingId, replayed: true }
    }

    // 3. Reglas de dominio.
    const now = deps.clock.now()
    if (session.status === 'cancelled') throw new DomainError('SESSION_CANCELLED', 'La clase fue cancelada')
    assertBookable(session.startsAt, now)
    if (input.maxAdvanceBookingDays !== undefined) {
      assertWithinAdvance(session.startsAt, now, input.maxAdvanceBookingDays)
    }

    const ledger = await loadLedger(tx, input.customerId)
    const allocations = planConsume(ledger, now, 1)

    // 4. Escribir. La garantía anti doble reserva es el índice único, no el chequeo previo.
    const bookingId = newId()
    try {
      await insertBooking(tx, {
        id: bookingId,
        sessionId: input.sessionId,
        resourceId: input.resourceId,
        customerId: input.customerId,
        status: 'confirmed',
      })
    } catch (e) {
      translateInsertBookingError(e)
    }
    for (const a of allocations) {
      await insertLedgerEntry(tx, input.customerId, {
        id: newId(),
        lotId: a.lotId,
        kind: 'use',
        credits: -a.credits,
        bookingId,
        occurredAt: now,
      })
    }

    // Aviso al cliente: se guarda en esta MISMA transacción (si algo falla arriba, no hay aviso; si el correo falla
    // después, la reserva sigue en pie y el aviso se reintenta).
    const facts = await loadBookingFacts(tx, bookingId)
    if (facts) {
      await enqueueOutbox(tx, {
        id: newId(),
        kind: 'booking_confirmed',
        customerId: input.customerId,
        payload: {
          title: facts.title,
          startsAt: facts.startsAt.toISOString(),
          resourceLabel: facts.resourceLabel,
        },
        dedupeKey: `booking_confirmed:${bookingId}`,
        now,
      })
    }

    await tx`update idempotency_key set result = ${tx.json({ bookingId })} where key = ${input.idempotencyKey}`
    return { bookingId, replayed: false }
  })
}

export interface CancelBookingInput {
  actor: Actor
  bookingId: string
  policy: CancellationPolicy
}

export interface CancelBookingResult {
  outcome: 'refund' | 'forfeit'
}

/** Cancela una reserva. A tiempo devuelve el crédito al mismo lote; tarde lo pierde. */
export async function cancelBooking(deps: Deps, input: CancelBookingInput): Promise<CancelBookingResult> {
  const newId = idOf(deps)
  return deps.sql.begin(async (tx) => {
    // Orden de locks: cliente → reserva (igual que reserveSeat, sin ciclos posibles).
    const peek = await findBooking(tx, input.bookingId)
    if (!peek) throw new DomainError('BOOKING_NOT_FOUND', 'Reserva no encontrada')
    requireAccess(input.actor, 'booking:cancel', peek.customerId)
    await lockCustomer(tx, peek.customerId)

    const booking = await findBooking(tx, input.bookingId, true)
    if (!booking) throw new DomainError('BOOKING_NOT_FOUND', 'Reserva no encontrada')
    const next = transition(booking.status as Parameters<typeof transition>[0], 'cancel')

    const now = deps.clock.now()
    const session = await findSession(tx, booking.sessionId)
    if (!session) throw new DomainError('SESSION_NOT_FOUND', 'Clase no encontrada')
    const outcome = cancellationOutcome(session.startsAt, now, input.policy)

    if (outcome === 'refund') {
      const ledger = await loadLedger(tx, booking.customerId)
      for (const entry of refundEntries(ledger, booking.id, now, newId)) {
        await insertLedgerEntry(tx, booking.customerId, entry)
      }
    }
    await setBookingStatus(tx, booking.id, next)
    const facts = await loadBookingFacts(tx, booking.id)
    if (facts) {
      await enqueueOutbox(tx, {
        id: newId(),
        kind: 'booking_cancelled',
        customerId: booking.customerId,
        payload: {
          title: facts.title,
          startsAt: facts.startsAt.toISOString(),
          resourceLabel: facts.resourceLabel,
          outcome,
        },
        dedupeKey: `booking_cancelled:${booking.id}`,
        now,
      })
    }
    return { outcome }
  })
}
