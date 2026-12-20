import type { Sql } from '@pilates/db'
import {
  type Actor,
  addDays,
  assertValidTimezone,
  can,
  localDateOf,
  localInstant,
  requirePermission,
  type SessionsSummary,
  summarizeSessions,
} from '@pilates/domain'
import type { PaymentMethod } from './payments'

/** Reservas que ocupan camilla. */
const OCCUPYING = ['held', 'confirmed', 'attended', 'no_show']
const DAY_MS = 86_400_000

export interface DashboardClass {
  id: string
  title: string
  startsAt: Date
  endsAt: Date
  status: 'scheduled' | 'cancelled'
  capacity: number
  booked: number
  attended: number
  noShow: number
}

export interface DailyPoint {
  /** "YYYY-MM-DD" local. */
  date: string
  booked: number
  seats: number
  cents: number
}

export interface Dashboard {
  generatedAt: Date
  /** Hoy (fecha local del estudio) y sus clases. */
  today: { date: string; classes: DashboardClass[] }
  /** Últimos 30 días contra los 30 anteriores (solo clases que ya empezaron). */
  period: {
    current: SessionsSummary
    previous: SessionsSummary
    activeCustomers: { current: number; previous: number }
    newCustomers: { current: number; previous: number }
  }
  /** Ingresos: solo con permiso de reportes (`report:view`); si no, `null`. */
  revenue: null | {
    current: number
    previous: number
    creditsSold: number
    byMethod: Array<{ method: PaymentMethod; cents: number }>
  }
  /** 14 días hasta hoy (incluido), uno por día local, sin huecos. */
  daily: DailyPoint[]
  /** Cosas que requieren una acción del equipo. */
  attention: {
    unmarked: Array<{ sessionId: string; title: string; startsAt: Date; pending: number }>
    lowFill: Array<{ sessionId: string; title: string; startsAt: Date; booked: number; capacity: number }>
    /** Solo con `credits:view:any`. */
    expiring: Array<{ customerId: string; fullName: string; credits: number; expiresAt: Date }> | null
    dormant: Array<{
      customerId: string
      fullName: string
      credits: number
      lastClassAt: Date | null
    }> | null
  }
  /** Clases por nombre, por ocupación, en los últimos 30 días. */
  topClasses: Array<{ title: string; sessions: number; occupancy: number | null }>
  /** Últimos movimientos: reservas (con su estado actual y la hora del último cambio) y cobros. */
  recent: Array<{
    kind: 'booking' | 'payment'
    at: Date
    customer: string
    detail: string
    /** Solo reservas: confirmed, held, attended, no_show o cancelled. */
    status?: string
  }>
}

export interface DashboardInput {
  timezone: string
}

export const EXPIRING_DAYS = 7
export const DORMANT_DAYS = 21
export const LOW_FILL_BELOW = 0.3
const LIST_LIMIT = 5

/**
 * Datos del panel del estudio. Operación (clases, reservas, alertas): `booking:view:any`. Ingresos: además
 * `report:view`. Créditos por vencer y clientes sin reservar: además `credits:view:any`. Todo se mide en días
 * locales del estudio; "últimos 30 días" incluye hoy.
 */
export async function getDashboard(
  deps: { sql: Sql; clock: { now(): Date } },
  actor: Actor,
  input: DashboardInput,
): Promise<Dashboard> {
  requirePermission(actor, 'booking:view:any')
  assertValidTimezone(input.timezone)
  const { sql } = deps
  const tz = input.timezone
  const now = deps.clock.now()
  const today = localDateOf(now, tz)
  const at = (date: string) => localInstant(date, '00:00', tz)
  const todayStart = at(today)
  const tomorrowStart = at(addDays(today, 1))
  const cur0 = at(addDays(today, -29))
  const prev0 = at(addDays(today, -59))
  const day14 = at(addDays(today, -13))
  const showRevenue = can(actor.role, 'report:view')
  const showCredits = can(actor.role, 'credits:view:any')
  const showPayments = can(actor.role, 'payment:confirm')

  const [resourceRow] = await sql<{ n: number }[]>`select count(*)::int as n from resource`
  const seatsPerClass = resourceRow?.n ?? 0

  type Win = {
    sessions: number
    cancelled: number
    booked: number
    attended: number
    no_show: number
    active: number
  }
  const windowStats = async (from: Date, to: Date): Promise<SessionsSummary & { active: number }> => {
    // Solo clases que ya empezaron: lo futuro todavía no es ocupación sino intención.
    const [r] = await sql<Win[]>`
      select count(distinct s.id)::int as sessions,
             count(distinct s.id) filter (where s.status = 'cancelled')::int as cancelled,
             count(b.id) filter (where s.status = 'scheduled' and b.status = any(${OCCUPYING}))::int as booked,
             count(b.id) filter (where s.status = 'scheduled' and b.status = 'attended')::int as attended,
             count(b.id) filter (where s.status = 'scheduled' and b.status = 'no_show')::int as no_show,
             count(distinct b.customer_id) filter (
               where s.status = 'scheduled' and b.status in ('confirmed', 'attended', 'no_show'))::int as active
      from class_session s left join booking b on b.session_id = s.id
      where s.starts_at >= ${from} and s.starts_at < ${to} and s.starts_at <= ${now}`
    const w = r as Win
    const scheduled = w.sessions - w.cancelled
    // Las clases vigentes, agregadas en una sola fila equivalente; las canceladas se informan aparte.
    const summary = summarizeSessions([
      {
        status: 'scheduled',
        capacity: scheduled * seatsPerClass,
        booked: w.booked,
        attended: w.attended,
        noShow: w.no_show,
      },
    ])
    return { ...summary, sessions: w.sessions, cancelledSessions: w.cancelled, active: w.active }
  }

  const customersIn = async (from: Date, to: Date) => {
    const [r] = await sql<{ n: number }[]>`
      select count(*)::int as n from customer where created_at >= ${from} and created_at < ${to}`
    return r?.n ?? 0
  }

  const [
    todayRows,
    cur,
    prev,
    newCur,
    newPrev,
    dailyRows,
    unmarkedRows,
    lowFillRows,
    topRows,
    recentBookings,
  ] = await Promise.all([
    sql<
      {
        id: string
        title: string
        starts_at: Date
        ends_at: Date
        status: 'scheduled' | 'cancelled'
        booked: number
        attended: number
        no_show: number
      }[]
    >`select s.id, s.title, s.starts_at, s.ends_at, s.status,
             count(b.id) filter (where b.status = any(${OCCUPYING}))::int as booked,
             count(b.id) filter (where b.status = 'attended')::int as attended,
             count(b.id) filter (where b.status = 'no_show')::int as no_show
      from class_session s left join booking b on b.session_id = s.id
      where s.starts_at >= ${todayStart} and s.starts_at < ${tomorrowStart}
      group by s.id order by s.starts_at, s.id`,
    windowStats(cur0, tomorrowStart),
    windowStats(prev0, cur0),
    customersIn(cur0, tomorrowStart),
    customersIn(prev0, cur0),
    sql<{ d: string; booked: number; sessions: number }[]>`
      select to_char((s.starts_at at time zone ${tz})::date, 'YYYY-MM-DD') as d,
             count(b.id) filter (where b.status = any(${OCCUPYING}))::int as booked,
             count(distinct s.id)::int as sessions
      from class_session s left join booking b on b.session_id = s.id
      where s.status = 'scheduled' and s.starts_at >= ${day14} and s.starts_at < ${tomorrowStart}
      group by 1`,
    // Clases ya terminadas (última semana) con reservas todavía sin marcar asistencia
    sql<{ id: string; title: string; starts_at: Date; pending: number }[]>`
      select s.id, s.title, s.starts_at, count(b.id)::int as pending
      from class_session s join booking b on b.session_id = s.id and b.status = 'confirmed'
      where s.status = 'scheduled' and s.ends_at <= ${now} and s.ends_at > ${new Date(now.getTime() - 7 * DAY_MS)}
      group by s.id order by s.starts_at desc, s.id`,
    // Próximas 48 h con poca gente
    sql<{ id: string; title: string; starts_at: Date; booked: number }[]>`
      select s.id, s.title, s.starts_at, count(b.id) filter (where b.status = any(${OCCUPYING}))::int as booked
      from class_session s left join booking b on b.session_id = s.id
      where s.status = 'scheduled' and s.starts_at > ${now} and s.starts_at <= ${new Date(now.getTime() + 2 * DAY_MS)}
      group by s.id
      having count(b.id) filter (where b.status = any(${OCCUPYING}))::numeric < ${LOW_FILL_BELOW * seatsPerClass}
      order by s.starts_at, s.id`,
    sql<{ title: string; sessions: number; booked: number }[]>`
      select s.title, count(distinct s.id)::int as sessions,
             count(b.id) filter (where b.status = any(${OCCUPYING}))::int as booked
      from class_session s left join booking b on b.session_id = s.id
      where s.status = 'scheduled' and s.starts_at >= ${cur0} and s.starts_at <= ${now}
      group by s.title`,
    sql<{ at: Date; customer: string; detail: string; status: string }[]>`
      select b.updated_at as at, c.full_name as customer, s.title as detail, b.status
      from booking b join customer c on c.id = b.customer_id join class_session s on s.id = b.session_id
      where b.status <> 'expired' order by b.updated_at desc, b.id limit 8`,
  ])

  // ---- ingresos (solo con permiso)
  let revenue: Dashboard['revenue'] = null
  let revenueByDay = new Map<string, number>()
  if (showRevenue) {
    const sum = async (from: Date, to: Date) => {
      const [r] = await sql<{ cents: string; credits: string }[]>`
        select coalesce(sum(amount_cents), 0)::text as cents, coalesce(sum(credits), 0)::text as credits
        from payment where voided_at is null and created_at >= ${from} and created_at < ${to}`
      return { cents: Number(r?.cents ?? 0), credits: Number(r?.credits ?? 0) }
    }
    const [c, p, methods, byDay] = await Promise.all([
      sum(cur0, tomorrowStart),
      sum(prev0, cur0),
      sql<{ method: PaymentMethod; cents: string }[]>`
        select method, sum(amount_cents)::text as cents from payment
        where voided_at is null and created_at >= ${cur0} and created_at < ${tomorrowStart}
        group by method order by sum(amount_cents) desc, method`,
      sql<{ d: string; cents: string }[]>`
        select to_char((created_at at time zone ${tz})::date, 'YYYY-MM-DD') as d, sum(amount_cents)::text as cents
        from payment where voided_at is null and created_at >= ${day14} and created_at < ${tomorrowStart}
        group by 1`,
    ])
    revenue = {
      current: c.cents,
      previous: p.cents,
      creditsSold: c.credits,
      byMethod: methods.map((m) => ({ method: m.method, cents: Number(m.cents) })),
    }
    revenueByDay = new Map(byDay.map((r) => [r.d, Number(r.cents)]))
  }

  // ---- créditos por vencer / clientes que no reservan (con permiso)
  let expiring: Dashboard['attention']['expiring'] = null
  let dormant: Dashboard['attention']['dormant'] = null
  if (showCredits) {
    const soon = new Date(now.getTime() + EXPIRING_DAYS * DAY_MS)
    const rows = await sql<{ id: string; full_name: string; credits: number; expires_at: Date }[]>`
      with lot as (
        select customer_id, lot_id, sum(credits)::int as available, max(expires_at) as expires_at
        from credit_ledger group by customer_id, lot_id)
      select c.id, c.full_name, sum(l.available)::int as credits, min(l.expires_at) as expires_at
      from lot l join customer c on c.id = l.customer_id
      where l.available > 0 and l.expires_at > ${now} and l.expires_at <= ${soon}
      group by c.id order by min(l.expires_at), c.id`
    expiring = rows.map((r) => ({
      customerId: r.id,
      fullName: r.full_name,
      credits: r.credits,
      expiresAt: r.expires_at,
    }))
    const since = new Date(now.getTime() - DORMANT_DAYS * DAY_MS)
    const drows = await sql<{ id: string; full_name: string; credits: number; last_at: Date | null }[]>`
      with lot as (
        select customer_id, lot_id, sum(credits)::int as available, max(expires_at) as expires_at
        from credit_ledger group by customer_id, lot_id),
      bal as (
        select customer_id, sum(available)::int as credits from lot
        where available > 0 and expires_at > ${now} group by customer_id)
      select c.id, c.full_name, bal.credits,
             (select max(s.starts_at) from booking b join class_session s on s.id = b.session_id
               where b.customer_id = c.id and b.status = any(${OCCUPYING})) as last_at
      from bal join customer c on c.id = bal.customer_id
      where not exists (
        select 1 from booking b join class_session s on s.id = b.session_id
        where b.customer_id = c.id and b.status = any(${OCCUPYING}) and s.starts_at >= ${since})
      order by last_at nulls first, c.id`
    dormant = drows.map((r) => ({
      customerId: r.id,
      fullName: r.full_name,
      credits: r.credits,
      lastClassAt: r.last_at,
    }))
  }

  // ---- pagos recientes (con permiso) mezclados con reservas
  const recent: Dashboard['recent'] = recentBookings.map((r) => ({
    kind: 'booking' as const,
    at: r.at,
    customer: r.customer,
    detail: r.detail,
    status: r.status,
  }))
  if (showPayments) {
    const pays = await sql<{ at: Date; customer: string; detail: string }[]>`
      select p.created_at as at, c.full_name as customer, p.package_name as detail
      from payment p join customer c on c.id = p.customer_id
      where p.voided_at is null order by p.created_at desc, p.id limit 8`
    for (const p of pays) recent.push({ kind: 'payment', at: p.at, customer: p.customer, detail: p.detail })
  }
  recent.sort((a, b) => b.at.getTime() - a.at.getTime())

  // ---- serie diaria sin huecos
  const byDate = new Map(dailyRows.map((r) => [r.d, r]))
  const daily: DailyPoint[] = []
  for (let i = 13; i >= 0; i--) {
    const date = addDays(today, -i)
    const r = byDate.get(date)
    daily.push({
      date,
      booked: r?.booked ?? 0,
      seats: (r?.sessions ?? 0) * seatsPerClass,
      cents: revenueByDay.get(date) ?? 0,
    })
  }

  const topClasses = topRows
    .map((r) => ({
      title: r.title,
      sessions: r.sessions,
      occupancy: r.sessions * seatsPerClass === 0 ? null : r.booked / (r.sessions * seatsPerClass),
    }))
    .sort((a, b) => (b.occupancy ?? -1) - (a.occupancy ?? -1) || a.title.localeCompare(b.title))
    .slice(0, LIST_LIMIT)

  return {
    generatedAt: now,
    today: {
      date: today,
      classes: todayRows.map((r) => ({
        id: r.id,
        title: r.title,
        startsAt: r.starts_at,
        endsAt: r.ends_at,
        status: r.status,
        capacity: seatsPerClass,
        booked: r.booked,
        attended: r.attended,
        noShow: r.no_show,
      })),
    },
    period: {
      current: cur,
      previous: prev,
      activeCustomers: { current: cur.active, previous: prev.active },
      newCustomers: { current: newCur, previous: newPrev },
    },
    revenue,
    daily,
    attention: {
      unmarked: unmarkedRows.map((r) => ({
        sessionId: r.id,
        title: r.title,
        startsAt: r.starts_at,
        pending: r.pending,
      })),
      lowFill: lowFillRows.map((r) => ({
        sessionId: r.id,
        title: r.title,
        startsAt: r.starts_at,
        booked: r.booked,
        capacity: seatsPerClass,
      })),
      expiring,
      dormant,
    },
    topClasses,
    recent: recent.slice(0, 8),
  }
}
