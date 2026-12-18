import type { Db } from './repo'

export type OutboxKind = 'booking_confirmed' | 'booking_cancelled' | 'class_cancelled' | 'payment_recorded'

export interface OutboxEventInput {
  id: string
  kind: OutboxKind
  customerId: string
  payload: Record<string, unknown>
  dedupeKey: string
  now: Date
}

/** Guarda el aviso DENTRO de la transacción del hecho. Repetir la misma `dedupeKey` no crea otro. */
export async function enqueueOutbox(tx: Db, e: OutboxEventInput): Promise<void> {
  await tx`
    insert into outbox_event (id, kind, customer_id, payload, dedupe_key, next_attempt_at, created_at)
    values (${e.id}, ${e.kind}, ${e.customerId}, ${tx.json(e.payload as never)}, ${e.dedupeKey}, ${e.now}, ${e.now})
    on conflict (dedupe_key) do nothing`
}

export interface BookingFacts {
  title: string
  startsAt: Date
  resourceLabel: string
}

/** Datos de la clase y la camilla de una reserva, para armar el aviso. */
export async function loadBookingFacts(tx: Db, bookingId: string): Promise<BookingFacts | null> {
  const [r] = await tx<{ title: string; starts_at: Date; label: string }[]>`
    select s.title, s.starts_at, r.label
    from booking b join class_session s on s.id = b.session_id join resource r on r.id = b.resource_id
    where b.id = ${bookingId}`
  return r ? { title: r.title, startsAt: r.starts_at, resourceLabel: r.label } : null
}

export interface ClaimedEvent {
  id: string
  kind: OutboxKind
  customerId: string
  payload: Record<string, unknown>
  attempts: number
  email: string | null
  fullName: string
}

/**
 * Toma hasta `limit` avisos vencidos y los reserva `lockMs` para este worker. `FOR UPDATE SKIP LOCKED`:
 * dos workers (o dos instancias de la web) nunca toman el mismo aviso.
 */
export async function claimDueEvents(
  tx: Db,
  now: Date,
  limit: number,
  lockMs: number,
): Promise<ClaimedEvent[]> {
  const rows = await tx<
    {
      id: string
      kind: OutboxKind
      customer_id: string
      payload: Record<string, unknown>
      attempts: number
      email: string | null
      full_name: string
    }[]
  >`
    with due as (
      select id from outbox_event
      where status = 'pending' and next_attempt_at <= ${now} and (locked_until is null or locked_until <= ${now})
      order by next_attempt_at, id limit ${limit} for update skip locked
    ), claimed as (
      update outbox_event e set locked_until = ${new Date(now.getTime() + lockMs)}
      from due where e.id = due.id
      returning e.id, e.kind, e.customer_id, e.payload, e.attempts
    )
    select c.id, c.kind, c.customer_id, c.payload, c.attempts, cu.email, cu.full_name
    from claimed c join customer cu on cu.id = c.customer_id
    order by c.id`
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    customerId: r.customer_id,
    payload: r.payload,
    attempts: r.attempts,
    email: r.email,
    fullName: r.full_name,
  }))
}

export async function markOutboxSent(tx: Db, id: string, now: Date): Promise<void> {
  await tx`update outbox_event set status = 'sent', sent_at = ${now}, locked_until = null, attempts = attempts + 1, last_error = null where id = ${id}`
}

export async function markOutboxSkipped(tx: Db, id: string, reason: string): Promise<void> {
  await tx`update outbox_event set status = 'skipped', locked_until = null, last_error = ${reason} where id = ${id}`
}

/** Falló el envío: o se reprograma (`retryAt`) o, si ya no hay más intentos, queda `failed` para revisión. */
export async function markOutboxFailed(
  tx: Db,
  id: string,
  retryAt: Date | null,
  code: string,
): Promise<void> {
  await tx`
    update outbox_event set attempts = attempts + 1, last_error = ${code}, locked_until = null,
      status = ${retryAt ? 'pending' : 'failed'}, next_attempt_at = coalesce(${retryAt}, next_attempt_at)
    where id = ${id}`
}
