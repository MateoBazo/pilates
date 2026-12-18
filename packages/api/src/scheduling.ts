import {
  type AttendeeRow,
  customersWithActiveBookings,
  enqueueOutbox,
  findScheduleItem,
  insertLedgerEntry,
  insertSessionIfAbsent,
  insertTemplate,
  listAttendeeRows,
  listBookingsOfCustomer,
  listScheduleRows,
  listTemplates,
  loadLedger,
  lockActiveBookingsOf,
  lockCustomer,
  lockSession,
  type MyBookingRow,
  markSessionCancelled,
  type ScheduleItem,
  type SeatRow,
  type Sql,
  seatMapRows,
  sessionExists,
  setBookingStatus,
  setTemplateActive,
  type TemplateRow,
} from '@pilates/db'
import {
  type Actor,
  assertValidSlot,
  assertValidTimezone,
  balance,
  type Clock,
  DomainError,
  occurrencesBetween,
  refundEntries,
  requireAccess,
  requirePermission,
  transition,
  type WeeklySlot,
} from '@pilates/domain'

export interface SchedulingDeps {
  sql: Sql
  clock: Clock
  newId?: () => string
}

const idOf = (d: Pick<SchedulingDeps, 'newId'>) => d.newId ?? (() => crypto.randomUUID())
const invalid = (msg: string) => new DomainError('SCHEDULE_INVALID', msg)

function cleanText(value: string, field: string): string {
  const v = value.trim()
  if (v.length === 0 || v.length > 120) throw invalid(`${field} debe tener entre 1 y 120 caracteres`)
  return v
}

// ───────────────────────────── administración (class:manage) ─────────────────────────────

export interface CreateTemplateInput extends WeeklySlot {
  title: string
  classTypeId: string
  coachId?: string | undefined
}

export async function createTemplate(
  deps: Pick<SchedulingDeps, 'sql' | 'newId'>,
  actor: Actor,
  input: CreateTemplateInput,
): Promise<{ templateId: string }> {
  requirePermission(actor, 'class:manage')
  assertValidSlot(input)
  const templateId = idOf(deps)()
  try {
    await deps.sql.begin((tx) =>
      insertTemplate(tx, {
        id: templateId,
        title: cleanText(input.title, 'title'),
        classTypeId: cleanText(input.classTypeId, 'classTypeId'),
        coachId: input.coachId?.trim() || null,
        weekday: input.weekday,
        startTime: input.startTime,
        durationMinutes: input.durationMinutes,
      }),
    )
  } catch (e) {
    if ((e as { code?: string }).code === '23505')
      throw new DomainError('SCHEDULE_DUPLICATE', 'Ya existe un horario igual para ese tipo de clase')
    throw e
  }
  return { templateId }
}

export async function setTemplateActiveStatus(
  deps: Pick<SchedulingDeps, 'sql'>,
  actor: Actor,
  templateId: string,
  active: boolean,
): Promise<void> {
  requirePermission(actor, 'class:manage')
  const found = await deps.sql.begin((tx) => setTemplateActive(tx, templateId, active))
  if (!found) throw invalid('Horario no encontrado')
}

export interface RetireTemplateResult {
  /** Clases futuras sin reservas que se cancelaron. */
  cancelledSessions: number
  /** Clases futuras que ya tienen reservas: se conservan (cancélalas una a una para devolver créditos). */
  keptWithBookings: number
}

/**
 * Retira un horario semanal: deja de generar clases y cancela las clases FUTURAS que todavía nadie reservó.
 * Las que ya tienen reservas no se tocan en silencio: se informa cuántas quedan para que el equipo decida
 * (cancelar la clase devuelve los créditos). Para cambiar la hora de un horario: retirarlo y crear uno nuevo.
 */
export async function retireTemplate(
  deps: SchedulingDeps,
  actor: Actor,
  templateId: string,
): Promise<RetireTemplateResult> {
  requirePermission(actor, 'class:manage')
  const found = await deps.sql.begin((tx) => setTemplateActive(tx, templateId, false))
  if (!found) throw invalid('Horario no encontrado')
  const now = deps.clock.now()
  const future = await deps.sql<{ id: string; bookings: string }[]>`
    select s.id, (select count(*) from booking b where b.session_id = s.id
                  and b.status in ('held', 'confirmed', 'attended', 'no_show'))::text as bookings
    from class_session s
    where s.template_id = ${templateId} and s.status = 'scheduled' and s.starts_at > ${now}
    order by s.starts_at`
  let cancelledSessions = 0
  let keptWithBookings = 0
  for (const s of future) {
    if (Number(s.bookings) > 0) {
      keptWithBookings++
      continue
    }
    try {
      // Si alguien reserva justo ahora, cancelSession la cancela y le devuelve el crédito: nunca queda mal.
      await cancelSession(deps, actor, { sessionId: s.id, reason: 'Horario retirado' })
      cancelledSessions++
    } catch (e) {
      if (!(e instanceof DomainError && e.code === 'SESSION_CANCELLED')) throw e
    }
  }
  return { cancelledSessions, keptWithBookings }
}

export async function getTemplates(
  deps: Pick<SchedulingDeps, 'sql'>,
  actor: Actor,
  opts: { onlyActive?: boolean } = {},
): Promise<TemplateRow[]> {
  requirePermission(actor, 'class:manage')
  return listTemplates(deps.sql, opts.onlyActive ?? false)
}

export interface MaterializeInput {
  /** Zona horaria del estudio (de su configuración). */
  timezone: string
  /** Fechas LOCALES "YYYY-MM-DD", ambas incluidas. */
  fromDate: string
  toDate: string
}

/**
 * Genera las sesiones concretas de todos los horarios activos. Es idempotente: correrlo dos veces,
 * o dos procesos a la vez, nunca duplica una clase. No crea sesiones que ya empezaron.
 */
export async function materializeSessions(
  deps: SchedulingDeps,
  actor: Actor,
  input: MaterializeInput,
): Promise<{ created: number; existing: number }> {
  requirePermission(actor, 'class:manage')
  assertValidTimezone(input.timezone)
  const now = deps.clock.now()
  const newId = idOf(deps)
  const templates = await listTemplates(deps.sql, true)

  let created = 0
  let existing = 0
  await deps.sql.begin(async (tx) => {
    for (const t of templates) {
      const slot: WeeklySlot = {
        weekday: t.weekday,
        startTime: t.startTime,
        durationMinutes: t.durationMinutes,
      }
      for (const o of occurrencesBetween(slot, input.timezone, input.fromDate, input.toDate)) {
        if (o.startsAt.getTime() <= now.getTime()) continue
        const inserted = await insertSessionIfAbsent(tx, {
          id: newId(),
          title: t.title,
          classTypeId: t.classTypeId,
          coachId: t.coachId,
          startsAt: o.startsAt,
          endsAt: o.endsAt,
          templateId: t.id,
        })
        if (inserted) created++
        else existing++
      }
    }
  })
  return { created, existing }
}

export interface CreateSessionInput {
  title: string
  classTypeId: string
  coachId?: string | undefined
  startsAt: Date
  durationMinutes: number
}

/** Clase suelta (fuera de un horario recurrente). */
export async function createSession(
  deps: SchedulingDeps,
  actor: Actor,
  input: CreateSessionInput,
): Promise<{ sessionId: string }> {
  requirePermission(actor, 'class:manage')
  if (!(input.startsAt instanceof Date) || Number.isNaN(input.startsAt.getTime()))
    throw invalid('startsAt inválido')
  if (!Number.isInteger(input.durationMinutes) || input.durationMinutes < 10 || input.durationMinutes > 180) {
    throw invalid('durationMinutes debe estar entre 10 y 180')
  }
  if (input.startsAt.getTime() <= deps.clock.now().getTime())
    throw invalid('La clase debe empezar en el futuro')
  const sessionId = idOf(deps)()
  await deps.sql.begin((tx) =>
    insertSessionIfAbsent(tx, {
      id: sessionId,
      title: cleanText(input.title, 'title'),
      classTypeId: cleanText(input.classTypeId, 'classTypeId'),
      coachId: input.coachId?.trim() || null,
      startsAt: input.startsAt,
      endsAt: new Date(input.startsAt.getTime() + input.durationMinutes * 60_000),
      templateId: null,
    }),
  )
  return { sessionId }
}

export interface CancelSessionResult {
  cancelledBookings: number
  refundedCredits: number
}

/**
 * El estudio cancela una clase. Todas las reservas activas se cancelan y se DEVUELVE el crédito siempre
 * (la política de cancelación tardía protege al estudio, no se aplica cuando cancela el estudio).
 * Orden de locks: sesión → clientes (por id) → reservas. Es todo-o-nada.
 */
export async function cancelSession(
  deps: SchedulingDeps,
  actor: Actor,
  input: { sessionId: string; reason: string },
): Promise<CancelSessionResult> {
  requirePermission(actor, 'class:manage')
  const reason = cleanText(input.reason, 'reason')
  const newId = idOf(deps)

  return deps.sql.begin(async (tx) => {
    const session = await lockSession(tx, input.sessionId, 'update')
    if (!session) throw new DomainError('SESSION_NOT_FOUND', 'Clase no encontrada')
    if (session.status === 'cancelled')
      throw new DomainError('SESSION_CANCELLED', 'La clase ya estaba cancelada')

    const now = deps.clock.now()
    await markSessionCancelled(tx, session.id, reason, now)

    let cancelledBookings = 0
    let refundedCredits = 0
    const [info] = await tx<{ title: string }[]>`select title from class_session where id = ${session.id}`
    // Clientes en orden de id: dos cancelaciones nunca se esperan en círculo.
    for (const customerId of await customersWithActiveBookings(tx, session.id)) {
      await lockCustomer(tx, customerId)
      const bookings = await lockActiveBookingsOf(tx, session.id, customerId) // re-lee ya bloqueado
      if (bookings.length === 0) continue // el cliente canceló justo antes
      let ledger = await loadLedger(tx, customerId)
      let refundedToCustomer = 0
      for (const b of bookings) {
        const next = transition(b.status as Parameters<typeof transition>[0], 'cancel')
        const refunds = refundEntries(ledger, b.id, now, newId)
        for (const entry of refunds) {
          await insertLedgerEntry(tx, customerId, entry)
          refundedCredits += entry.credits
          refundedToCustomer += entry.credits
        }
        ledger = [...ledger, ...refunds]
        await setBookingStatus(tx, b.id, next)
        cancelledBookings++
      }
      await enqueueOutbox(tx, {
        id: newId(),
        kind: 'class_cancelled',
        customerId,
        payload: {
          title: info?.title ?? 'Clase',
          startsAt: session.startsAt.toISOString(),
          reason,
          creditsRefunded: refundedToCustomer,
        },
        dedupeKey: `class_cancelled:${session.id}:${customerId}`,
        now,
      })
    }
    return { cancelledBookings, refundedCredits }
  })
}

// ───────────────────────────── consultas ─────────────────────────────

export interface ScheduleQuery {
  from: Date
  to: Date
}

/**
 * Agenda con disponibilidad. PÚBLICA (la web muestra cupos sin iniciar sesión): solo cantidades,
 * nunca quién reservó.
 */
export async function getSchedule(
  deps: Pick<SchedulingDeps, 'sql'>,
  query: ScheduleQuery,
): Promise<ScheduleView[]> {
  if (!(query.from < query.to)) throw invalid('El rango de fechas es inválido')
  if (query.to.getTime() - query.from.getTime() > 62 * 86_400_000)
    throw invalid('El rango no puede superar 62 días')
  const rows = await listScheduleRows(deps.sql, query.from, query.to)
  return rows.map((r) => ({
    ...r,
    available: r.status === 'cancelled' ? 0 : Math.max(0, r.capacity - r.taken),
  }))
}

export type ScheduleView = ScheduleItem & { available: number }

/** Mapa de camillas de una clase. PÚBLICO: solo libre/ocupada, sin datos personales. */
export async function getSeatMap(deps: Pick<SchedulingDeps, 'sql'>, sessionId: string): Promise<SeatRow[]> {
  if (!(await sessionExists(deps.sql, sessionId)))
    throw new DomainError('SESSION_NOT_FOUND', 'Clase no encontrada')
  return seatMapRows(deps.sql, sessionId)
}

/** Reservas de un cliente: el propio cliente, o el equipo con permiso sobre cualquiera. */
export async function getBookingsOf(
  deps: Pick<SchedulingDeps, 'sql'>,
  actor: Actor,
  customerId: string,
): Promise<MyBookingRow[]> {
  requireAccess(actor, 'booking:view', customerId)
  return listBookingsOfCustomer(deps.sql, customerId)
}

/** Quién asiste a una clase. Solo el equipo (coach, recepción, admin, owner): lleva datos personales. */
export async function getAttendees(
  deps: Pick<SchedulingDeps, 'sql'>,
  actor: Actor,
  sessionId: string,
): Promise<AttendeeRow[]> {
  requirePermission(actor, 'booking:view:any')
  if (!(await sessionExists(deps.sql, sessionId)))
    throw new DomainError('SESSION_NOT_FOUND', 'Clase no encontrada')
  return listAttendeeRows(deps.sql, sessionId)
}

/** Créditos vigentes (no vencidos) de un cliente. Él mismo, o el equipo con permiso sobre cualquiera. */
export async function getCreditBalance(
  deps: Pick<SchedulingDeps, 'sql' | 'clock'>,
  actor: Actor,
  customerId: string,
): Promise<number> {
  requireAccess(actor, 'credits:view', customerId)
  const ledger = await deps.sql.begin((tx) => loadLedger(tx, customerId))
  return balance(ledger, deps.clock.now())
}

/** Una clase con su disponibilidad. PÚBLICA. Devuelve null si no existe (o el id no es un UUID válido). */
export async function getSession(
  deps: Pick<SchedulingDeps, 'sql'>,
  sessionId: string,
): Promise<ScheduleView | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)) return null
  const item = await findScheduleItem(deps.sql, sessionId)
  return item
    ? { ...item, available: item.status === 'cancelled' ? 0 : Math.max(0, item.capacity - item.taken) }
    : null
}
