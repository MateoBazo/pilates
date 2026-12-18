import type { Sql } from './index'
import type { Db } from './repo'

export type SessionStatus = 'scheduled' | 'cancelled'

export interface TemplateInput {
  id: string
  title: string
  classTypeId: string
  coachId: string | null
  weekday: number
  startTime: string
  durationMinutes: number
}

export async function insertTemplate(tx: Db, t: TemplateInput): Promise<void> {
  await tx`insert into class_template (id, title, class_type_id, coach_id, weekday, start_time, duration_minutes)
           values (${t.id}, ${t.title}, ${t.classTypeId}, ${t.coachId}, ${t.weekday}, ${t.startTime}, ${t.durationMinutes})`
}

export interface TemplateRow {
  id: string
  title: string
  classTypeId: string
  coachId: string | null
  weekday: number
  startTime: string
  durationMinutes: number
  active: boolean
}

type RawTemplate = {
  id: string
  title: string
  class_type_id: string
  coach_id: string | null
  weekday: number
  start_time: string
  duration_minutes: number
  active: boolean
}

export async function listTemplates(db: Sql | Db, onlyActive: boolean): Promise<TemplateRow[]> {
  const rows = await (db as Sql)<RawTemplate[]>`
    select id, title, class_type_id, coach_id, weekday, to_char(start_time, 'HH24:MI') as start_time, duration_minutes, active
    from class_template where (${onlyActive} = false or active) order by weekday, start_time`
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    classTypeId: r.class_type_id,
    coachId: r.coach_id,
    weekday: r.weekday,
    startTime: r.start_time,
    durationMinutes: r.duration_minutes,
    active: r.active,
  }))
}

export async function setTemplateActive(tx: Db, id: string, active: boolean): Promise<boolean> {
  const rows = await tx`update class_template set active = ${active} where id = ${id} returning id`
  return rows.length > 0
}

export interface SessionInput {
  id: string
  title: string
  classTypeId: string
  coachId: string | null
  startsAt: Date
  endsAt: Date
  templateId: string | null
}

/** Inserta la sesión salvo que ya exista (misma plantilla y hora). Devuelve si se creó. */
export async function insertSessionIfAbsent(tx: Db, s: SessionInput): Promise<boolean> {
  const rows = await tx`
    insert into class_session (id, title, class_type_id, coach_id, starts_at, ends_at, template_id)
    values (${s.id}, ${s.title}, ${s.classTypeId}, ${s.coachId}, ${s.startsAt}, ${s.endsAt}, ${s.templateId})
    on conflict (template_id, starts_at) where template_id is not null do nothing
    returning id`
  return rows.length > 0
}

export interface LockedSession {
  id: string
  startsAt: Date
  status: SessionStatus
}

/**
 * Bloquea la sesión. `share`: reservar (muchas a la vez). `update`: cancelar la clase (espera a las
 * reservas en curso y hace que las siguientes vean la sesión ya cancelada).
 */
export async function lockSession(
  tx: Db,
  id: string,
  mode: 'share' | 'update',
): Promise<LockedSession | null> {
  const rows =
    mode === 'share'
      ? await tx<{ id: string; starts_at: Date; status: SessionStatus }[]>`
          select id, starts_at, status from class_session where id = ${id} for share`
      : await tx<{ id: string; starts_at: Date; status: SessionStatus }[]>`
          select id, starts_at, status from class_session where id = ${id} for update`
  const r = rows[0]
  return r ? { id: r.id, startsAt: r.starts_at, status: r.status } : null
}

export async function markSessionCancelled(tx: Db, id: string, reason: string, at: Date): Promise<void> {
  await tx`update class_session set status = 'cancelled', cancelled_at = ${at}, cancel_reason = ${reason} where id = ${id}`
}

export async function customersWithActiveBookings(tx: Db, sessionId: string): Promise<string[]> {
  const rows = await tx<{ customer_id: string }[]>`
    select distinct customer_id from booking
    where session_id = ${sessionId} and status in ('held', 'confirmed') order by customer_id`
  return rows.map((r) => r.customer_id)
}

export async function lockActiveBookingsOf(
  tx: Db,
  sessionId: string,
  customerId: string,
): Promise<Array<{ id: string; status: string }>> {
  return tx<{ id: string; status: string }[]>`
    select id, status from booking
    where session_id = ${sessionId} and customer_id = ${customerId} and status in ('held', 'confirmed')
    order by id for update`
}

// ───────────── lecturas (no necesitan transacción) ─────────────

export interface ScheduleItem {
  id: string
  title: string
  classTypeId: string | null
  coachId: string | null
  startsAt: Date
  endsAt: Date
  status: SessionStatus
  capacity: number
  taken: number
}

export async function findScheduleItem(db: Sql, sessionId: string): Promise<ScheduleItem | null> {
  const rows = await db<
    {
      id: string
      title: string
      class_type_id: string | null
      coach_id: string | null
      starts_at: Date
      ends_at: Date
      status: SessionStatus
      capacity: number
      taken: number
    }[]
  >`
    select s.id, s.title, s.class_type_id, s.coach_id, s.starts_at, s.ends_at, s.status,
           (select count(*)::int from resource) as capacity,
           count(b.id)::int as taken
    from class_session s
    left join booking b on b.session_id = s.id and b.status in ('held', 'confirmed', 'attended', 'no_show')
    where s.id = ${sessionId}
    group by s.id`
  const r = rows[0]
  if (!r) return null
  return {
    id: r.id,
    title: r.title,
    classTypeId: r.class_type_id,
    coachId: r.coach_id,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    status: r.status,
    capacity: r.capacity,
    taken: r.taken,
  }
}

export async function listScheduleRows(db: Sql, from: Date, to: Date): Promise<ScheduleItem[]> {
  const rows = await db<
    {
      id: string
      title: string
      class_type_id: string | null
      coach_id: string | null
      starts_at: Date
      ends_at: Date
      status: SessionStatus
      capacity: number
      taken: number
    }[]
  >`
    select s.id, s.title, s.class_type_id, s.coach_id, s.starts_at, s.ends_at, s.status,
           (select count(*)::int from resource) as capacity,
           count(b.id)::int as taken
    from class_session s
    left join booking b on b.session_id = s.id and b.status in ('held', 'confirmed', 'attended', 'no_show')
    where s.starts_at >= ${from} and s.starts_at < ${to}
    group by s.id order by s.starts_at, s.id`
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    classTypeId: r.class_type_id,
    coachId: r.coach_id,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    status: r.status,
    capacity: r.capacity,
    taken: r.taken,
  }))
}

export interface SeatRow {
  resourceId: string
  label: string
  position: number
  taken: boolean
}

export async function seatMapRows(db: Sql, sessionId: string): Promise<SeatRow[]> {
  const rows = await db<{ id: string; label: string; position: number; taken: boolean }[]>`
    select r.id, r.label, r.position, (b.id is not null) as taken
    from resource r
    left join booking b on b.resource_id = r.id and b.session_id = ${sessionId}
                       and b.status in ('held', 'confirmed', 'attended', 'no_show')
    order by r.position`
  return rows.map((r) => ({ resourceId: r.id, label: r.label, position: r.position, taken: r.taken }))
}

export async function sessionExists(db: Sql, sessionId: string): Promise<boolean> {
  const rows = await db`select 1 from class_session where id = ${sessionId}`
  return rows.length > 0
}

export interface MyBookingRow {
  bookingId: string
  status: string
  sessionId: string
  title: string
  startsAt: Date
  endsAt: Date
  sessionStatus: SessionStatus
  resourceLabel: string
}

export async function listBookingsOfCustomer(db: Sql, customerId: string): Promise<MyBookingRow[]> {
  const rows = await db<
    {
      booking_id: string
      status: string
      session_id: string
      title: string
      starts_at: Date
      ends_at: Date
      session_status: SessionStatus
      label: string
    }[]
  >`
    select b.id as booking_id, b.status, s.id as session_id, s.title, s.starts_at, s.ends_at,
           s.status as session_status, r.label
    from booking b join class_session s on s.id = b.session_id join resource r on r.id = b.resource_id
    where b.customer_id = ${customerId} order by s.starts_at desc, b.id`
  return rows.map((r) => ({
    bookingId: r.booking_id,
    status: r.status,
    sessionId: r.session_id,
    title: r.title,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    sessionStatus: r.session_status,
    resourceLabel: r.label,
  }))
}

export interface AttendeeRow {
  bookingId: string
  status: string
  customerId: string
  fullName: string
  phone: string
  resourceLabel: string
  position: number
}

export async function listAttendeeRows(db: Sql, sessionId: string): Promise<AttendeeRow[]> {
  const rows = await db<
    {
      booking_id: string
      status: string
      customer_id: string
      full_name: string
      phone: string
      label: string
      position: number
    }[]
  >`
    select b.id as booking_id, b.status, c.id as customer_id, c.full_name, c.phone, r.label, r.position
    from booking b join customer c on c.id = b.customer_id join resource r on r.id = b.resource_id
    where b.session_id = ${sessionId} and b.status in ('held', 'confirmed', 'attended', 'no_show')
    order by r.position`
  return rows.map((r) => ({
    bookingId: r.booking_id,
    status: r.status,
    customerId: r.customer_id,
    fullName: r.full_name,
    phone: r.phone,
    resourceLabel: r.label,
    position: r.position,
  }))
}
