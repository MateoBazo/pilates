import {
  seedCustomer,
  seedPurchase,
  seedResources,
  startTestDatabase,
  type TestDatabase,
} from '@pilates/db/testing'
import { DomainError, fixedClock } from '@pilates/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { markAttendance } from './attendance'
import { cancelBooking, reserveSeat } from './booking'
import { recordManualPayment, voidPayment } from './payments'
import { getReport } from './reports'
import { cancelSession, createSession } from './scheduling'
import { actorFor, adminActor, coachActor, frontDeskActor } from './test-actors'

const TZ = 'America/La_Paz' // UTC−4
let db: TestDatabase
let resources: string[]
const at = (iso: string) => ({ sql: db.sql, clock: fixedClock(new Date(iso)) })
const PACK = { id: 'pack-4', name: 'Pack 4', credits: 4, priceCents: 28000, validityDays: 30 }
let n = 0
const key = () => `rep-${++n}-xxxxxxxx`

beforeAll(async () => {
  db = await startTestDatabase()
  resources = await seedResources(db.sql, 10)
})
afterAll(async () => {
  await db?.stop()
})

async function pay(when: string, method: 'cash' | 'transfer' | 'qr', pkg = PACK) {
  const c = await seedCustomer(db.sql)
  const r = await recordManualPayment(at(when), {
    actor: frontDeskActor,
    idempotencyKey: key(),
    customerId: c,
    package: pkg,
    method,
  })
  return { customerId: c, paymentId: r.paymentId }
}
const report = (from: string, to: string, actor = adminActor) =>
  getReport({ sql: db.sql }, actor, { timezone: TZ, fromDate: from, toDate: to })

describe('getReport: ingresos', () => {
  it('suma por método los pagos del período; las anulaciones no cuentan como ingreso (se informan aparte)', async () => {
    // Período aislado: junio 2030, para no mezclarse con otros tests
    await pay('2030-06-10T15:00:00Z', 'cash')
    await pay('2030-06-11T15:00:00Z', 'cash', { ...PACK, priceCents: 10000, credits: 1 })
    await pay('2030-06-12T15:00:00Z', 'qr')
    const bad = await pay('2030-06-13T15:00:00Z', 'transfer')
    await voidPayment(at('2030-06-14T15:00:00Z'), {
      actor: adminActor,
      paymentId: bad.paymentId,
      reason: 'Error de monto',
    })

    const r = await report('2030-06-01', '2030-06-30')
    expect(r.income.byMethod).toEqual([
      { method: 'cash', count: 2, cents: 38000 },
      { method: 'qr', count: 1, cents: 28000 },
    ])
    expect(r.income).toMatchObject({ totalCents: 66000, paymentsCount: 3, creditsSold: 9, voidedCount: 1 })
  })

  it('los límites del período son los días LOCALES del estudio (no UTC)', async () => {
    // 2030-09-30 23:30 en La Paz = 2030-10-01 03:30 UTC → pertenece a SEPTIEMBRE
    await pay('2030-10-01T03:30:00Z', 'cash')
    // 2030-10-01 00:10 en La Paz = 04:10 UTC → pertenece a OCTUBRE
    await pay('2030-10-01T04:10:00Z', 'cash')
    expect((await report('2030-09-01', '2030-09-30')).income.paymentsCount).toBe(1)
    expect((await report('2030-10-01', '2030-10-31')).income.paymentsCount).toBe(1)
    // un solo día, incluido
    expect((await report('2030-10-01', '2030-10-01')).income.paymentsCount).toBe(1)
  })

  it('un período sin pagos da ceros', async () => {
    const r = await report('2031-01-01', '2031-01-31')
    expect(r.income).toEqual({
      totalCents: 0,
      paymentsCount: 0,
      creditsSold: 0,
      byMethod: [],
      voidedCount: 0,
    })
    expect(r.sessions).toEqual([])
    expect(r.summary.occupancy).toBeNull()
  })
})

describe('getReport: clases', () => {
  async function classWithBookings(startsAt: string, title: string, count: number) {
    const { sessionId } = await createSession(at('2032-01-01T00:00:00Z'), adminActor, {
      title,
      classTypeId: 'reformer',
      startsAt: new Date(startsAt),
      durationMinutes: 50,
    })
    const bookings: Array<{ customerId: string; bookingId: string }> = []
    for (let i = 0; i < count; i++) {
      const customerId = await seedCustomer(db.sql)
      await seedPurchase(
        db.sql,
        customerId,
        2,
        new Date('2033-01-01T00:00:00Z'),
        new Date('2031-12-01T00:00:00Z'),
      )
      const { bookingId } = await reserveSeat(at('2032-01-01T00:00:00Z'), {
        actor: actorFor(customerId),
        idempotencyKey: key(),
        customerId,
        sessionId,
        resourceId: resources[i] as string,
      })
      bookings.push({ customerId, bookingId })
    }
    return { sessionId, bookings }
  }

  it('cuenta reservas, asistencias y no-shows por clase y calcula ocupación y asistencia', async () => {
    const a = await classWithBookings('2032-02-10T11:00:00Z', 'A', 5)
    const during = at('2032-02-10T11:10:00Z')
    for (const [i, b] of a.bookings.entries()) {
      if (i < 3)
        await markAttendance(during, { actor: frontDeskActor, bookingId: b.bookingId, attended: true })
      if (i === 3)
        await markAttendance(during, { actor: frontDeskActor, bookingId: b.bookingId, attended: false })
    }
    const r = await report('2032-02-01', '2032-02-28')
    expect(r.sessions).toHaveLength(1)
    expect(r.sessions[0]).toMatchObject({
      title: 'A',
      capacity: 10,
      booked: 5,
      attended: 3,
      noShow: 1,
      status: 'scheduled',
    })
    expect(r.summary.occupancy).toBeCloseTo(0.5)
    expect(r.summary.attendanceRate).toBeCloseTo(3 / 4)
  })

  it('una reserva cancelada no cuenta como ocupada; una clase cancelada no entra en ocupación', async () => {
    const a = await classWithBookings('2032-03-10T11:00:00Z', 'B', 4)
    await cancelBooking(at('2032-03-09T11:00:00Z'), {
      actor: actorFor(a.bookings[0]?.customerId as string),
      bookingId: a.bookings[0]?.bookingId as string,
      policy: { freeCancelHoursBefore: 6 },
    })
    const c = await classWithBookings('2032-03-12T11:00:00Z', 'C', 3)
    await cancelSession(at('2032-03-11T11:00:00Z'), adminActor, { sessionId: c.sessionId, reason: 'Lluvia' })
    await classWithBookings('2032-04-05T11:00:00Z', 'Abril', 2) // fuera del período (posterior)
    const r = await report('2032-03-01', '2032-03-31')
    expect(r.sessions.find((s) => s.title === 'B')).toMatchObject({ booked: 3 })
    expect(r.sessions.find((s) => s.title === 'C')).toMatchObject({ status: 'cancelled', booked: 0 })
    expect(r.sessions.map((x) => x.title)).toEqual(['B', 'C']) // ni la de febrero ni la de abril
    expect(r.summary).toMatchObject({ sessions: 2, cancelledSessions: 1, booked: 3 })
    expect(r.summary.occupancy).toBeCloseTo(3 / 10)
  })
})

describe('getReport: acceso y validación', () => {
  it.each([
    ['recepción', frontDeskActor],
    ['coach', coachActor],
    ['cliente', actorFor('x')],
  ])('%s NO ve reportes', async (_n, actor) => {
    await expect(report('2032-01-01', '2032-01-31', actor)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it.each([
    ['rango invertido', '2032-02-01', '2032-01-01'],
    ['rango enorme', '2020-01-01', '2032-01-01'],
    ['fecha inexistente', '2032-02-30', '2032-03-01'],
    ['fecha mal formada', 'ayer', 'hoy'],
  ])('rechaza %s', async (_n, f, t) => {
    await expect(report(f, t)).rejects.toBeInstanceOf(DomainError)
  })

  it('rechaza una zona horaria inválida', async () => {
    await expect(
      getReport({ sql: db.sql }, adminActor, {
        timezone: 'Marte/Olimpo',
        fromDate: '2032-01-01',
        toDate: '2032-01-02',
      }),
    ).rejects.toBeInstanceOf(DomainError)
  })
})
