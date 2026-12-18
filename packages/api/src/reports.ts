import type { Sql } from '@pilates/db'
import {
  type Actor,
  addDays,
  assertValidTimezone,
  DomainError,
  localInstant,
  requirePermission,
  type SessionsSummary,
  summarizeSessions,
} from '@pilates/domain'
import type { PaymentMethod } from './payments'

export interface ReportInput {
  /** Zona horaria del estudio. */
  timezone: string
  /** Fechas LOCALES "YYYY-MM-DD", ambas incluidas. */
  fromDate: string
  toDate: string
}

export interface ReportSession {
  id: string
  title: string
  startsAt: Date
  status: 'scheduled' | 'cancelled'
  capacity: number
  booked: number
  attended: number
  noShow: number
}

export interface Report {
  income: {
    totalCents: number
    paymentsCount: number
    creditsSold: number
    byMethod: Array<{ method: PaymentMethod; count: number; cents: number }>
    /** Pagos del período que se anularon después (no suman al ingreso). */
    voidedCount: number
  }
  sessions: ReportSession[]
  summary: SessionsSummary
}

const MAX_DAYS = 366

/**
 * Reporte del período: ingresos (pagos NO anulados) y clases (ocupación y asistencia). Solo admin/owner
 * (`report:view`). Los días son del estudio: "2026-03-01 a 2026-03-31" va de las 00:00 locales del 1 hasta
 * las 24:00 locales del 31, sea cual sea la zona.
 */
export async function getReport(deps: { sql: Sql }, actor: Actor, input: ReportInput): Promise<Report> {
  requirePermission(actor, 'report:view')
  assertValidTimezone(input.timezone)
  const from = localInstant(input.fromDate, '00:00', input.timezone)
  const to = localInstant(addDays(input.toDate, 1), '00:00', input.timezone) // exclusivo
  if (to.getTime() <= from.getTime())
    throw new DomainError('SCHEDULE_INVALID', 'fromDate no puede ser posterior a toDate')
  if ((to.getTime() - from.getTime()) / 86_400_000 > MAX_DAYS + 1) {
    throw new DomainError('SCHEDULE_INVALID', `El período no puede superar ${MAX_DAYS} días`)
  }

  const methods = await deps.sql<{ method: PaymentMethod; n: string; cents: string; credits: string }[]>`
    select method, count(*)::text as n, coalesce(sum(amount_cents), 0)::text as cents,
           coalesce(sum(credits), 0)::text as credits
    from payment where created_at >= ${from} and created_at < ${to} and voided_at is null
    group by method order by method`
  const [voided] = await deps.sql<{ n: string }[]>`
    select count(*)::text as n from payment
    where created_at >= ${from} and created_at < ${to} and voided_at is not null`

  const rows = await deps.sql<
    {
      id: string
      title: string
      starts_at: Date
      status: 'scheduled' | 'cancelled'
      capacity: number
      booked: number
      attended: number
      no_show: number
    }[]
  >`select s.id, s.title, s.starts_at, s.status, (select count(*)::int from resource) as capacity,
           count(b.id) filter (where b.status in ('held', 'confirmed', 'attended', 'no_show'))::int as booked,
           count(b.id) filter (where b.status = 'attended')::int as attended,
           count(b.id) filter (where b.status = 'no_show')::int as no_show
    from class_session s left join booking b on b.session_id = s.id
    where s.starts_at >= ${from} and s.starts_at < ${to}
    group by s.id order by s.starts_at, s.id`
  const sessions: ReportSession[] = rows.map((r) => ({
    id: r.id,
    title: r.title,
    startsAt: r.starts_at,
    status: r.status,
    capacity: r.capacity,
    booked: r.booked,
    attended: r.attended,
    noShow: r.no_show,
  }))

  const byMethod = methods.map((m) => ({ method: m.method, count: Number(m.n), cents: Number(m.cents) }))
  return {
    income: {
      totalCents: byMethod.reduce((t, m) => t + m.cents, 0),
      paymentsCount: byMethod.reduce((t, m) => t + m.count, 0),
      creditsSold: methods.reduce((t, m) => t + Number(m.credits), 0),
      byMethod,
      voidedCount: Number(voided?.n ?? 0),
    },
    sessions,
    summary: summarizeSessions(sessions),
  }
}
