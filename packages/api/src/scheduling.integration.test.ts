import {
  seedCustomer,
  seedPurchase,
  seedResources,
  startTestDatabase,
  type TestDatabase,
} from '@pilates/db/testing'
import { fixedClock } from '@pilates/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cancelBooking, reserveSeat } from './booking'
import {
  cancelSession,
  createSession,
  createTemplate,
  getAttendees,
  getBookingsOf,
  getCreditBalance,
  getSchedule,
  getSeatMap,
  getSession,
  getTemplates,
  materializeSessions,
  setTemplateActiveStatus,
} from './scheduling'
import { actorFor, adminActor, coachActor, frontDeskActor } from './test-actors'

const TZ = 'America/La_Paz'
const NOW = new Date('2026-03-09T12:00:00Z') // lunes 08:00 en La Paz
const EXPIRY = new Date('2026-09-01T00:00:00Z')
const policy = { freeCancelHoursBefore: 6 }

let db: TestDatabase
let resources: string[]
beforeAll(async () => {
  db = await startTestDatabase()
  resources = await seedResources(db.sql, 10)
})
afterAll(async () => {
  await db?.stop()
})

const deps = (clock = fixedClock(NOW)) => ({ sql: db.sql, clock })
let k = 0
const key = () => `sch-${++k}`
const monday = {
  title: 'Reformer 07:00',
  classTypeId: 'reformer',
  weekday: 1,
  startTime: '07:00',
  durationMinutes: 50,
}

async function resetSchedule() {
  await db.sql`delete from credit_ledger`.catch(() => {}) // append-only: se ignora; los tests usan clientes nuevos
}
void resetSchedule

async function customerWithCredits(credits = 5) {
  const id = await seedCustomer(db.sql)
  if (credits > 0) await seedPurchase(db.sql, id, credits, EXPIRY, NOW)
  return id
}

describe('horarios recurrentes', () => {
  it('solo quien tiene class:manage los crea, edita y consulta', async () => {
    for (const actor of [coachActor, frontDeskActor, actorFor('c1')]) {
      await expect(createTemplate(deps(), actor, monday)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(getTemplates(deps(), actor)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(setTemplateActiveStatus(deps(), actor, crypto.randomUUID(), false)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      await expect(
        materializeSessions(deps(), actor, { timezone: TZ, fromDate: '2026-03-09', toDate: '2026-03-30' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
  })

  it('crea un horario y no deja duplicarlo', async () => {
    const t = { ...monday, classTypeId: 'dup-type' }
    await createTemplate(deps(), adminActor, t)
    await expect(createTemplate(deps(), adminActor, t)).rejects.toMatchObject({ code: 'SCHEDULE_DUPLICATE' })
  })

  it.each([
    [{ weekday: 9 }],
    [{ startTime: '7am' }],
    [{ durationMinutes: 1 }],
    [{ title: '   ' }],
    [{ classTypeId: '' }],
    [{ title: 'x'.repeat(121) }],
  ])('rechaza un horario inválido %j', async (patch) => {
    await expect(
      createTemplate(deps(), adminActor, { ...monday, classTypeId: 'inv', ...patch }),
    ).rejects.toMatchObject({
      code: 'SCHEDULE_INVALID',
    })
  })

  it('materializa en UTC desde la hora local de La Paz, sin duplicar al repetir', async () => {
    const db2 = await startTestDatabase()
    try {
      const d = { sql: db2.sql, clock: fixedClock(NOW) }
      await createTemplate(d, adminActor, monday)
      const first = await materializeSessions(d, adminActor, {
        timezone: TZ,
        fromDate: '2026-03-09',
        toDate: '2026-03-30',
      })
      // lunes 9 ya empezó (08:00 local, la clase era 07:00): quedan 16, 23 y 30
      expect(first).toEqual({ created: 3, existing: 0 })
      const again = await materializeSessions(d, adminActor, {
        timezone: TZ,
        fromDate: '2026-03-09',
        toDate: '2026-03-30',
      })
      expect(again).toEqual({ created: 0, existing: 3 })
      const rows = await db2.sql`select starts_at from class_session order by starts_at`
      expect(rows.map((r) => (r.starts_at as Date).toISOString())).toEqual([
        '2026-03-16T11:00:00.000Z',
        '2026-03-23T11:00:00.000Z',
        '2026-03-30T11:00:00.000Z',
      ])
    } finally {
      await db2.stop()
    }
  })

  it('un horario desactivado deja de generar clases', async () => {
    const db2 = await startTestDatabase()
    try {
      const d = { sql: db2.sql, clock: fixedClock(NOW) }
      const { templateId } = await createTemplate(d, adminActor, monday)
      await setTemplateActiveStatus(d, adminActor, templateId, false)
      expect(
        await materializeSessions(d, adminActor, {
          timezone: TZ,
          fromDate: '2026-03-09',
          toDate: '2026-03-30',
        }),
      ).toEqual({
        created: 0,
        existing: 0,
      })
      expect((await getTemplates(d, adminActor, { onlyActive: true })).length).toBe(0)
      expect((await getTemplates(d, adminActor)).length).toBe(1)
      await expect(setTemplateActiveStatus(d, adminActor, crypto.randomUUID(), true)).rejects.toMatchObject({
        code: 'SCHEDULE_INVALID',
      })
    } finally {
      await db2.stop()
    }
  })

  it('rechaza zona horaria o rango inválidos al materializar', async () => {
    await expect(
      materializeSessions(deps(), adminActor, {
        timezone: 'Marte/Olimpo',
        fromDate: '2026-03-09',
        toDate: '2026-03-30',
      }),
    ).rejects.toMatchObject({ code: 'SCHEDULE_INVALID' })
    await expect(
      materializeSessions(deps(), adminActor, { timezone: TZ, fromDate: '2026-03-30', toDate: '2026-03-09' }),
    ).rejects.toMatchObject({ code: 'SCHEDULE_INVALID' })
  })
})

describe('clase suelta', () => {
  const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000)

  it('crea una clase futura; rechaza pasadas, duración inválida y fechas inválidas', async () => {
    const { sessionId } = await createSession(deps(), adminActor, {
      title: 'Especial',
      classTypeId: 'reformer',
      startsAt: at(48),
      durationMinutes: 50,
    })
    const [row] = await db.sql`select ends_at, starts_at, status from class_session where id = ${sessionId}`
    expect(
      (row as { ends_at: Date }).ends_at.getTime() - (row as { starts_at: Date }).starts_at.getTime(),
    ).toBe(50 * 60_000)
    expect(row?.status).toBe('scheduled')
    const base = { title: 'X', classTypeId: 'reformer', durationMinutes: 50 }
    await expect(createSession(deps(), adminActor, { ...base, startsAt: at(-1) })).rejects.toMatchObject({
      code: 'SCHEDULE_INVALID',
    })
    await expect(
      createSession(deps(), adminActor, { ...base, startsAt: new Date('x') }),
    ).rejects.toMatchObject({ code: 'SCHEDULE_INVALID' })
    await expect(
      createSession(deps(), adminActor, { ...base, startsAt: at(5), durationMinutes: 500 }),
    ).rejects.toMatchObject({ code: 'SCHEDULE_INVALID' })
    await expect(createSession(deps(), coachActor, { ...base, startsAt: at(5) })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
  })
})

describe('agenda pública y mapa de camillas', () => {
  async function session(hoursAhead: number) {
    const { sessionId } = await createSession(deps(), adminActor, {
      title: `Clase +${hoursAhead}h`,
      classTypeId: 'reformer',
      startsAt: new Date(NOW.getTime() + hoursAhead * 3_600_000),
      durationMinutes: 50,
    })
    return sessionId
  }

  it('muestra cupos reales (10 − ocupadas) sin revelar quién reservó', async () => {
    const sessionId = await session(30)
    for (let i = 0; i < 3; i++) {
      const customerId = await customerWithCredits()
      await reserveSeat(deps(), {
        actor: actorFor(customerId),
        idempotencyKey: key(),
        customerId,
        sessionId,
        resourceId: resources[i] as string,
      })
    }
    const schedule = await getSchedule(deps(), { from: NOW, to: new Date(NOW.getTime() + 7 * 86_400_000) })
    const item = schedule.find((s) => s.id === sessionId)
    expect(item).toMatchObject({ capacity: 10, taken: 3, available: 7, status: 'scheduled' })
    expect(JSON.stringify(item)).not.toMatch(/customer|phone|full_name/i)
  })

  it('el mapa de camillas marca ocupadas exactamente las reservadas', async () => {
    const sessionId = await session(31)
    const customerId = await customerWithCredits()
    await reserveSeat(deps(), {
      actor: actorFor(customerId),
      idempotencyKey: key(),
      customerId,
      sessionId,
      resourceId: resources[4] as string,
    })
    const map = await getSeatMap(deps(), sessionId)
    expect(map).toHaveLength(10)
    expect(map.filter((s) => s.taken).map((s) => s.position)).toEqual([5])
    expect(map.map((s) => s.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(Object.keys(map[0] as object).sort()).toEqual(['label', 'position', 'resourceId', 'taken']) // nada personal
  })

  it('una camilla cancelada vuelve a aparecer libre y suma al cupo', async () => {
    const sessionId = await session(32)
    const customerId = await customerWithCredits()
    const { bookingId } = await reserveSeat(deps(), {
      actor: actorFor(customerId),
      idempotencyKey: key(),
      customerId,
      sessionId,
      resourceId: resources[0] as string,
    })
    await cancelBooking(deps(), { actor: actorFor(customerId), bookingId, policy })
    expect((await getSeatMap(deps(), sessionId)).every((s) => !s.taken)).toBe(true)
    const item = (
      await getSchedule(deps(), { from: NOW, to: new Date(NOW.getTime() + 7 * 86_400_000) })
    ).find((s) => s.id === sessionId)
    expect(item?.available).toBe(10)
  })

  it('valida el rango consultado y la clase pedida', async () => {
    await expect(getSchedule(deps(), { from: NOW, to: NOW })).rejects.toMatchObject({
      code: 'SCHEDULE_INVALID',
    })
    await expect(
      getSchedule(deps(), { from: NOW, to: new Date(NOW.getTime() + 63 * 86_400_000) }),
    ).rejects.toMatchObject({ code: 'SCHEDULE_INVALID' })
    await expect(getSeatMap(deps(), crypto.randomUUID())).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
  })

  it('las reservas de un cliente: solo el dueño o el equipo con permiso', async () => {
    const sessionId = await session(33)
    const a = await customerWithCredits()
    const b = await customerWithCredits()
    await reserveSeat(deps(), {
      actor: actorFor(a),
      idempotencyKey: key(),
      customerId: a,
      sessionId,
      resourceId: resources[1] as string,
    })
    const mine = await getBookingsOf(deps(), actorFor(a), a)
    expect(mine.some((m) => m.sessionId === sessionId && m.resourceLabel === 'Camilla 2')).toBe(true)
    await expect(getBookingsOf(deps(), actorFor(b), a)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getBookingsOf(deps(), coachActor, a)).resolves.toBeTruthy() // el coach ve reservas (booking:view:any)
    await expect(getBookingsOf(deps(), frontDeskActor, a)).resolves.toBeTruthy()
  })

  it('la lista de asistentes lleva datos personales: solo el equipo, nunca un cliente', async () => {
    const sessionId = await session(34)
    const a = await customerWithCredits()
    await reserveSeat(deps(), {
      actor: actorFor(a),
      idempotencyKey: key(),
      customerId: a,
      sessionId,
      resourceId: resources[2] as string,
    })
    const list = await getAttendees(deps(), coachActor, sessionId)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ resourceLabel: 'Camilla 3', status: 'confirmed', customerId: a })
    await expect(getAttendees(deps(), actorFor(a), sessionId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getAttendees(deps(), adminActor, crypto.randomUUID())).rejects.toMatchObject({
      code: 'SESSION_NOT_FOUND',
    })
  })
})

describe('reservas y política del estudio', () => {
  it('respeta el máximo de días de anticipación', async () => {
    const { sessionId } = await createSession(deps(), adminActor, {
      title: 'Lejana',
      classTypeId: 'reformer',
      startsAt: new Date(NOW.getTime() + 20 * 86_400_000),
      durationMinutes: 50,
    })
    const customerId = await customerWithCredits()
    const base = { actor: actorFor(customerId), customerId, sessionId, resourceId: resources[0] as string }
    await expect(
      reserveSeat(deps(), { ...base, idempotencyKey: key(), maxAdvanceBookingDays: 14 }),
    ).rejects.toMatchObject({ code: 'BOOKING_TOO_FAR' })
    await expect(
      reserveSeat(deps(), { ...base, idempotencyKey: key(), maxAdvanceBookingDays: 21 }),
    ).resolves.toBeTruthy()
  })
})

describe('cancelar una clase (la cancela el estudio)', () => {
  async function fullSession() {
    const { sessionId } = await createSession(deps(), adminActor, {
      title: 'A cancelar',
      classTypeId: 'reformer',
      startsAt: new Date(NOW.getTime() + 2 * 3_600_000),
      durationMinutes: 50,
    })
    const customers: string[] = []
    for (let i = 0; i < 4; i++) {
      const customerId = await customerWithCredits(3)
      await reserveSeat(deps(), {
        actor: actorFor(customerId),
        idempotencyKey: key(),
        customerId,
        sessionId,
        resourceId: resources[i] as string,
      })
      customers.push(customerId)
    }
    return { sessionId, customers }
  }
  const credits = async (id: string) => {
    const [r] = await db.sql<
      { s: string }[]
    >`select coalesce(sum(credits),0)::text as s from credit_ledger where customer_id = ${id}`
    return Number(r?.s)
  }

  it('cancela todas las reservas y devuelve el crédito a TODOS, incluso dentro de la ventana de cancelación tardía', async () => {
    const { sessionId, customers } = await fullSession() // empieza en 2 h: una cancelación del cliente perdería el crédito
    for (const c of customers) expect(await credits(c)).toBe(2)
    const out = await cancelSession(deps(), adminActor, { sessionId, reason: 'Coach enferma' })
    expect(out).toEqual({ cancelledBookings: 4, refundedCredits: 4 })
    for (const c of customers) expect(await credits(c)).toBe(3)
    const [s] =
      await db.sql`select status, cancel_reason, cancelled_at from class_session where id = ${sessionId}`
    expect(s).toMatchObject({ status: 'cancelled', cancel_reason: 'Coach enferma' })
    expect((await getSeatMap(deps(), sessionId)).every((x) => !x.taken)).toBe(true)
    const item = (await getSchedule(deps(), { from: NOW, to: new Date(NOW.getTime() + 86_400_000) })).find(
      (x) => x.id === sessionId,
    )
    expect(item).toMatchObject({ status: 'cancelled', available: 0 })
  })

  it('después no se puede reservar la clase cancelada', async () => {
    const { sessionId } = await fullSession()
    await cancelSession(deps(), adminActor, { sessionId, reason: 'Feriado' })
    const customerId = await customerWithCredits()
    await expect(
      reserveSeat(deps(), {
        actor: actorFor(customerId),
        idempotencyKey: key(),
        customerId,
        sessionId,
        resourceId: resources[9] as string,
      }),
    ).rejects.toMatchObject({ code: 'SESSION_CANCELLED' })
    expect(await credits(customerId)).toBe(5)
  })

  it('no se cancela dos veces ni sin permiso ni sin motivo; una clase inexistente falla', async () => {
    const { sessionId } = await fullSession()
    await expect(cancelSession(deps(), coachActor, { sessionId, reason: 'x' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    await expect(cancelSession(deps(), frontDeskActor, { sessionId, reason: 'x' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    await expect(cancelSession(deps(), adminActor, { sessionId, reason: '  ' })).rejects.toMatchObject({
      code: 'SCHEDULE_INVALID',
    })
    await cancelSession(deps(), adminActor, { sessionId, reason: 'ok' })
    await expect(cancelSession(deps(), adminActor, { sessionId, reason: 'ok' })).rejects.toMatchObject({
      code: 'SESSION_CANCELLED',
    })
    await expect(
      cancelSession(deps(), adminActor, { sessionId: crypto.randomUUID(), reason: 'ok' }),
    ).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
  })

  it('las reservas ya canceladas por el cliente no se reembolsan dos veces', async () => {
    const { sessionId, customers } = await fullSession()
    const [first] = await db.sql<
      { id: string }[]
    >`select id from booking where session_id = ${sessionId} and customer_id = ${customers[0] as string}`
    await cancelBooking(deps(), {
      actor: actorFor(customers[0] as string),
      bookingId: first?.id as string,
      policy: { freeCancelHoursBefore: 0 },
    })
    const out = await cancelSession(deps(), adminActor, { sessionId, reason: 'Feriado' })
    expect(out.cancelledBookings).toBe(3) // las otras 3
    expect(await credits(customers[0] as string)).toBe(3) // 3 − 1 + 1 (su propia cancelación), sin devolución extra
  })
})

describe('saldo de créditos', () => {
  it('suma los vigentes, descuenta los usados y no cuenta los vencidos', async () => {
    const id = await customerWithCredits(5)
    expect(await getCreditBalance(deps(), actorFor(id), id)).toBe(5)
    const { sessionId } = await createSession(deps(), adminActor, {
      title: 'Saldo',
      classTypeId: 'reformer',
      startsAt: new Date(NOW.getTime() + 40 * 3_600_000),
      durationMinutes: 50,
    })
    await reserveSeat(deps(), {
      actor: actorFor(id),
      idempotencyKey: key(),
      customerId: id,
      sessionId,
      resourceId: resources[5] as string,
    })
    expect(await getCreditBalance(deps(), actorFor(id), id)).toBe(4)
    // pasado el vencimiento del lote ya no hay créditos
    expect(
      await getCreditBalance(
        { sql: db.sql, clock: fixedClock(new Date(EXPIRY.getTime() + 1000)) },
        actorFor(id),
        id,
      ),
    ).toBe(0)
  })

  it('solo el dueño o el equipo con permiso pueden consultarlo', async () => {
    const a = await customerWithCredits(2)
    const b = await customerWithCredits(2)
    await expect(getCreditBalance(deps(), actorFor(b), a)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getCreditBalance(deps(), frontDeskActor, a)).resolves.toBe(2)
  })
})

describe('una clase puntual', () => {
  it('devuelve la clase con sus cupos; null si no existe o el id no es un UUID', async () => {
    const { sessionId } = await createSession(deps(), adminActor, {
      title: 'Puntual',
      classTypeId: 'reformer',
      startsAt: new Date(NOW.getTime() + 60 * 3_600_000),
      durationMinutes: 50,
    })
    const customerId = await customerWithCredits()
    await reserveSeat(deps(), {
      actor: actorFor(customerId),
      idempotencyKey: key(),
      customerId,
      sessionId,
      resourceId: resources[7] as string,
    })
    expect(await getSession(deps(), sessionId)).toMatchObject({
      id: sessionId,
      title: 'Puntual',
      capacity: 10,
      taken: 1,
      available: 9,
    })
    expect(await getSession(deps(), crypto.randomUUID())).toBeNull()
    expect(await getSession(deps(), 'no-es-uuid')).toBeNull()
    expect(await getSession(deps(), "'; drop table class_session; --")).toBeNull()
    await cancelSession(deps(), adminActor, { sessionId, reason: 'x' })
    expect(await getSession(deps(), sessionId)).toMatchObject({ status: 'cancelled', available: 0 })
  })
})
