import type { LedgerEntry } from '@pilates/domain'
import type postgres from 'postgres'

/** Los repositorios solo se usan dentro de una transacción (`sql.begin`). */
export type Db = postgres.TransactionSql

interface LedgerRow {
  id: string
  lot_id: string
  kind: LedgerEntry['kind']
  credits: number
  expires_at: Date | null
  booking_id: string | null
  reason: string | null
  occurred_at: Date
}

/** Serializa las operaciones de dinero/créditos de UN cliente (otros clientes no se bloquean). */
export async function lockCustomer(tx: Db, customerId: string): Promise<boolean> {
  const rows = await tx`select id from customer where id = ${customerId} for update`
  return rows.length > 0
}

export async function loadLedger(tx: Db, customerId: string): Promise<LedgerEntry[]> {
  const rows = await tx<LedgerRow[]>`
    select id, lot_id, kind, credits, expires_at, booking_id, reason, occurred_at
    from credit_ledger where customer_id = ${customerId} order by occurred_at, id`
  return rows.map((r) => ({
    id: r.id,
    lotId: r.lot_id,
    kind: r.kind,
    credits: r.credits,
    expiresAt: r.expires_at ?? undefined,
    bookingId: r.booking_id ?? undefined,
    reason: r.reason ?? undefined,
    occurredAt: r.occurred_at,
  }))
}

export async function insertLedgerEntry(
  tx: Db,
  customerId: string,
  e: LedgerEntry,
  actor: string | null = null,
): Promise<void> {
  await tx`
    insert into credit_ledger (id, customer_id, lot_id, kind, credits, expires_at, booking_id, reason, actor, occurred_at)
    values (${e.id}, ${customerId}, ${e.lotId}, ${e.kind}, ${e.credits}, ${e.expiresAt ?? null},
            ${e.bookingId ?? null}, ${e.reason ?? null}, ${actor}, ${e.occurredAt})`
}

export interface SessionRow {
  id: string
  startsAt: Date
}

export async function findSession(tx: Db, sessionId: string): Promise<SessionRow | null> {
  const [row] = await tx<
    { id: string; starts_at: Date }[]
  >`select id, starts_at from class_session where id = ${sessionId}`
  return row ? { id: row.id, startsAt: row.starts_at } : null
}

export interface BookingRow {
  id: string
  sessionId: string
  resourceId: string
  customerId: string
  status: string
}

type RawBooking = { id: string; session_id: string; resource_id: string; customer_id: string; status: string }
const toBooking = (r: RawBooking): BookingRow => ({
  id: r.id,
  sessionId: r.session_id,
  resourceId: r.resource_id,
  customerId: r.customer_id,
  status: r.status,
})

export async function findBooking(tx: Db, bookingId: string, forUpdate = false): Promise<BookingRow | null> {
  const [row] = forUpdate
    ? await tx<
        RawBooking[]
      >`select id, session_id, resource_id, customer_id, status from booking where id = ${bookingId} for update`
    : await tx<
        RawBooking[]
      >`select id, session_id, resource_id, customer_id, status from booking where id = ${bookingId}`
  return row ? toBooking(row) : null
}

export async function insertBooking(
  tx: Db,
  b: { id: string; sessionId: string; resourceId: string; customerId: string; status: string },
): Promise<void> {
  await tx`insert into booking (id, session_id, resource_id, customer_id, status)
           values (${b.id}, ${b.sessionId}, ${b.resourceId}, ${b.customerId}, ${b.status})`
}

export async function setBookingStatus(tx: Db, bookingId: string, status: string): Promise<void> {
  await tx`update booking set status = ${status}, updated_at = now() where id = ${bookingId}`
}

export interface PostgresError {
  code?: string
  constraint_name?: string
}

/** Lee SQLSTATE y nombre de constraint; NUNCA el texto del mensaje (STANDARDS §5.2). */
export function pgError(e: unknown): PostgresError {
  return typeof e === 'object' && e !== null ? (e as PostgresError) : {}
}
