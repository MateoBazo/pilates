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
import { reserveSeat } from './booking'
import { type Dashboard, getDashboard } from './dashboard'
import { recordManualPayment } from './payments'
import { cancelSession, createSession } from './scheduling'
import { actorFor, adminActor, coachActor, frontDeskActor } from './test-actors'

const TZ = 'America/La_Paz' // UTC−4
let db: TestDatabase
let resources: string[]
const at = (iso: string) => ({ sql: db.sql, clock: fixedClock(new Date(iso)) })
const PACK = { id: 'pack-4', name: 'Pack 4', credits: 4, priceCents: 28000, validityDays: 30 }
let n = 0
const key = () => `dash-${++n}-xxxxxxxx`
const HOUR = 3_600_000
const DAY = 24 * HOUR

beforeAll(async () => {
  db = await startTestDatabase()
  resources = await seedResources(db.sql, 10)
})
afterAll(async () => {
  await db?.stop()
})

/** Cada prueba usa su propio "ahora" en un año distinto: las ventanas del panel (30/60 días) no se mezclan. */
const dash = (now: string, actor = adminActor): Promise<Dashboard> =>
  getDashboard({ sql: db.sql, clock: fixedClock(new Date(now)) }, actor, { timezone: TZ })

const ago = (now: string, ms: number) => new Date(new Date(now).getTime() - ms)
const iso = (d: Date) => d.toISOString()

async function customerWithCredits(created = new Date('2030-01-01T00:00:00Z')) {
  const id = await seedCustomer(db.sql)
  await db.sql`update customer set created_at = ${created} where id = ${id}`
  return id
}

/** Crea una clase y `count` reservas hechas mucho antes; `mark` marca asistencia (true/false/null = sin marcar). */
async function klass(
  startsAt: string,
  title: string,
  mark: Array<boolean | null>,
  opts: { customers?: string[] } = {},
) {
  const early = new Date(new Date(startsAt).getTime() - 40 * DAY).toISOString()
  const { sessionId } = await createSession(at(early), adminActor, {
    title,
    classTypeId: 'reformer',
    startsAt: new Date(startsAt),
    durationMinutes: 50,
  })
  const bookings: Array<{ customerId: string; bookingId: string }> = []
  for (const [i, m] of mark.entries()) {
    const customerId = opts.customers?.[i] ?? (await customerWithCredits())
    if (!opts.customers?.[i])
      await seedPurchase(
        db.sql,
        customerId,
        3,
        new Date('2099-01-01T00:00:00Z'),
        new Date('2029-12-01T00:00:00Z'),
      )
    const { bookingId } = await reserveSeat(at(early), {
      actor: actorFor(customerId),
      idempotencyKey: key(),
      customerId,
      sessionId,
      resourceId: resources[i] as string,
    })
    bookings.push({ customerId, bookingId })
    if (m !== null) {
      await markAttendance(at(iso(new Date(new Date(startsAt).getTime() + 10 * 60_000))), {
        actor: frontDeskActor,
        bookingId,
        attended: m,
      })
    }
  }
  return { sessionId, bookings }
}

describe('getDashboard: hoy y período', () => {
  const NOW = '2036-03-10T15:00:00Z' // 11:00 en La Paz

  it('lista las clases de HOY (día local) con sus reservas y asistencia; las de otro día no entran', async () => {
    await klass('2036-03-10T13:00:00Z', 'Hoy 9', [true, true, false, null]) // 09:00 local
    await klass('2036-03-11T02:00:00Z', 'Esta noche', [null]) // 22:00 local del 10 → HOY aunque en UTC sea el 11
    await klass('2036-03-10T03:00:00Z', 'Anoche', [null]) // 23:00 local del 9 → AYER
    await klass('2036-03-11T13:00:00Z', 'Mañana', [null])
    const d = await dash(NOW)
    expect(d.today.date).toBe('2036-03-10')
    expect(d.today.classes.map((c) => c.title)).toEqual(['Hoy 9', 'Esta noche'])
    expect(d.today.classes[0]).toMatchObject({ booked: 4, attended: 2, noShow: 1, capacity: 10 })
  })

  it('«hoy» es el día LOCAL: a las 21:00 en La Paz ya es mañana en UTC, pero sigue siendo el mismo día', async () => {
    const d = await dash('2080-05-11T01:00:00Z') // 21:00 del 10 de mayo en La Paz
    expect(d.today.date).toBe('2080-05-10')
    expect(d.daily[13]?.date).toBe('2080-05-10')
  })

  it('serie diaria: 14 días sin huecos que terminan hoy, con reservas por DÍA LOCAL', async () => {
    const d = await dash(NOW)
    expect(d.daily).toHaveLength(14)
    expect(d.daily[13]?.date).toBe('2036-03-10')
    expect(d.daily[0]?.date).toBe('2036-02-26')
    const dates = d.daily.map((p) => p.date)
    expect(new Set(dates).size).toBe(14)
    expect([...dates].sort()).toEqual(dates)
    // "Anoche" (1 reserva, 23:00 local del 9) cuenta el día 9, no el 10
    expect(d.daily.find((p) => p.date === '2036-03-09')).toMatchObject({ booked: 1, seats: 10 })
    expect(d.daily.find((p) => p.date === '2036-03-10')).toMatchObject({ booked: 5, seats: 20 })
    expect(d.daily.find((p) => p.date === '2036-03-05')).toMatchObject({ booked: 0, seats: 0 })
  })

  it('ocupación y asistencia del período solo cuentan clases que YA empezaron y no las canceladas', async () => {
    const now = '2040-06-15T15:00:00Z'
    await klass('2040-06-10T13:00:00Z', 'P1', [true, true, true, false, null]) // 5 reservas
    await klass('2040-06-12T13:00:00Z', 'P2', [true, null]) // 2 reservas
    await klass('2040-06-20T13:00:00Z', 'Futura', [null, null, null]) // futura: no cuenta
    await klass('2040-06-15T20:00:00Z', 'Hoy más tarde', [null, null]) // hoy, pero todavía no empieza: no cuenta
    const cancelled = await klass('2040-06-11T13:00:00Z', 'Cancelada', [null, null])
    await cancelSession(at('2040-06-09T00:00:00Z'), adminActor, {
      sessionId: cancelled.sessionId,
      reason: 'x',
    })
    const d = await dash(now)
    expect(d.period.current).toMatchObject({
      sessions: 3,
      cancelledSessions: 1,
      booked: 7,
      attended: 4,
      noShow: 1,
    })
    expect(d.period.current.occupancy).toBeCloseTo(7 / 20) // 2 clases vigentes × 10
    expect(d.period.current.attendanceRate).toBeCloseTo(4 / 5)
    expect(d.period.activeCustomers.current).toBe(7)
    expect(d.period.previous.sessions).toBe(0)
    expect(d.period.previous.occupancy).toBeNull() // sin datos: no se inventa 0 %
  })

  it('compara con los 30 días anteriores y cuenta clientes nuevos de cada ventana', async () => {
    const now = '2044-09-30T15:00:00Z'
    await klass('2044-09-20T13:00:00Z', 'Actual', [true, true]) // ventana actual
    await klass('2044-08-10T13:00:00Z', 'Previa', [true]) // ventana anterior (30–60 días)
    await klass('2044-06-01T13:00:00Z', 'Antigua', [true, true, true]) // fuera de ambas
    await db.sql`insert into customer (full_name, phone, created_at) values
      ('Nueva A', '1', ${new Date('2044-09-01T12:00:00Z')}), ('Nueva B', '1', ${new Date('2044-09-29T12:00:00Z')}),
      ('Previa', '1', ${new Date('2044-08-05T12:00:00Z')})`
    const d = await dash(now)
    expect(d.period.current.booked).toBe(2)
    expect(d.period.previous.booked).toBe(1)
    expect(d.period.newCustomers).toEqual({ current: 2, previous: 1 })
    expect(d.period.activeCustomers).toEqual({ current: 2, previous: 1 })
  })

  it('los mejores horarios van por ocupación, de mayor a menor', async () => {
    const now = '2048-05-20T15:00:00Z'
    await klass('2048-05-10T13:00:00Z', 'Llena', [true, true, true, true, true, true, true, true])
    await klass('2048-05-11T13:00:00Z', 'Mediana', [true, true, true, true])
    await klass('2048-05-12T13:00:00Z', 'Vacía', [true])
    const d = await dash(now)
    expect(d.topClasses.map((t) => t.title)).toEqual(['Llena', 'Mediana', 'Vacía'])
    expect(d.topClasses[0]?.occupancy).toBeCloseTo(0.8)
  })
})

describe('getDashboard: ingresos', () => {
  it('suma los últimos 30 días contra los 30 previos, sin anulados, por método y por día local', async () => {
    const now = '2052-04-30T15:00:00Z'
    const pay = async (when: string, method: 'cash' | 'transfer' | 'qr') => {
      const c = await seedCustomer(db.sql)
      return recordManualPayment(at(when), {
        actor: frontDeskActor,
        idempotencyKey: key(),
        customerId: c,
        package: PACK,
        method,
      })
    }
    await pay('2052-04-29T15:00:00Z', 'cash')
    await pay('2052-04-10T15:00:00Z', 'transfer')
    const voided = await pay('2052-04-12T15:00:00Z', 'qr')
    await db.sql`update payment set voided_at = ${new Date('2052-04-13T00:00:00Z')}, voided_by = 'x', void_reason = 'x'
                 where id = ${voided.paymentId}`
    await pay('2052-03-15T15:00:00Z', 'cash') // ventana anterior (30–60 días)
    await pay('2052-01-01T15:00:00Z', 'cash') // fuera
    const d = await dash(now)
    expect(d.revenue).toMatchObject({ current: 56000, previous: 28000, creditsSold: 8 })
    expect(d.revenue?.byMethod).toEqual([
      { method: 'cash', cents: 28000 },
      { method: 'transfer', cents: 28000 },
    ])
    expect(d.daily.find((p) => p.date === '2052-04-29')?.cents).toBe(28000)
    expect(d.daily.find((p) => p.date === '2052-04-10')).toBeUndefined() // fuera de los 14 días
  })
})

describe('getDashboard: qué requiere atención', () => {
  it('clases terminadas con reservas sin marcar (última semana), con cuántas faltan', async () => {
    const now = '2056-02-20T15:00:00Z'
    await klass('2056-02-19T13:00:00Z', 'Sin marcar', [true, null, null]) // 2 pendientes
    await klass('2056-02-18T13:00:00Z', 'Todo marcado', [true, false])
    await klass('2056-02-01T13:00:00Z', 'Muy vieja', [null]) // más de 7 días: se deja de reclamar
    await klass('2056-02-20T18:00:00Z', 'Aún no empieza', [null]) // futura
    const d = await dash(now)
    expect(d.attention.unmarked).toEqual([expect.objectContaining({ title: 'Sin marcar', pending: 2 })])
  })

  it('clases de las próximas 48 h con menos del 30 % de ocupación', async () => {
    const now = '2060-07-10T15:00:00Z'
    await klass('2060-07-11T13:00:00Z', 'Casi vacía', [null]) // 1/10
    await klass('2060-07-11T14:00:00Z', 'Justo en el límite', [null, null, null]) // 3/10 = 30 %: no
    await klass('2060-07-11T15:00:00Z', 'Con gente', [null, null, null, null, null])
    await klass('2060-07-14T13:00:00Z', 'Lejana', []) // más de 48 h
    const cancelled = await klass('2060-07-11T16:00:00Z', 'Cancelada', [])
    await cancelSession(at('2060-07-01T00:00:00Z'), adminActor, {
      sessionId: cancelled.sessionId,
      reason: 'x',
    })
    const empty = await klass('2060-07-10T20:00:00Z', 'Hoy vacía', [])
    const d = await dash(now)
    expect(d.attention.lowFill.map((l) => l.title)).toEqual(['Hoy vacía', 'Casi vacía'])
    expect(d.attention.lowFill[1]).toMatchObject({ booked: 1, capacity: 10 })
    expect(empty.sessionId).toBeTruthy()
  })

  it('créditos que vencen en 7 días: solo con saldo, aún vigentes y sumados por cliente', async () => {
    const now = '2064-01-10T15:00:00Z'
    const mk = async (credits: number, expires: Date) => {
      const c = await customerWithCredits()
      await seedPurchase(db.sql, c, credits, expires, ago(now, 30 * DAY))
      return c
    }
    const soon = await mk(3, new Date(new Date(now).getTime() + 2 * DAY))
    await seedPurchase(db.sql, soon, 2, new Date(new Date(now).getTime() + 5 * DAY), ago(now, 20 * DAY))
    await mk(2, new Date(new Date(now).getTime() + 20 * DAY)) // vence lejos
    await mk(2, new Date(new Date(now).getTime() - DAY)) // ya venció
    const d = await dash(now)
    expect(d.attention.expiring).toHaveLength(1)
    expect(d.attention.expiring?.[0]).toMatchObject({ customerId: soon, credits: 5 })
    expect(d.attention.expiring?.[0]?.expiresAt.toISOString()).toBe('2064-01-12T15:00:00.000Z') // el más próximo
  })

  it('clientes con créditos que no reservan hace 21 días (o nunca); quien tiene clase próxima no', async () => {
    const now = '2068-08-10T15:00:00Z'
    const withCredits = async () => {
      const c = await customerWithCredits()
      await seedPurchase(db.sql, c, 3, new Date('2099-01-01T00:00:00Z'), new Date('2068-01-01T00:00:00Z'))
      return c
    }
    const longAgo = await withCredits()
    await klass('2068-07-01T13:00:00Z', 'Hace mucho', [true], { customers: [longAgo] })
    const never = await withCredits()
    const recent = await withCredits()
    await klass('2068-08-05T13:00:00Z', 'Reciente', [true], { customers: [recent] })
    const upcoming = await withCredits()
    await klass('2068-08-20T13:00:00Z', 'Próxima', [null], { customers: [upcoming] })
    const noCredits = await customerWithCredits() // sin saldo: no es "dormido", no hay qué activar
    const d = await dash(now)
    const ids = d.attention.dormant?.map((x) => x.customerId) ?? []
    expect(ids).toContain(longAgo)
    expect(ids).toContain(never)
    expect(ids).not.toContain(recent)
    expect(ids).not.toContain(upcoming)
    expect(ids).not.toContain(noCredits)
    // quienes nunca vinieron van primero (más urgente), con fecha nula; después, del más antiguo al más reciente
    const rows = d.attention.dormant ?? []
    expect(rows.find((x) => x.customerId === never)?.lastClassAt).toBeNull()
    const firstDated = rows.findIndex((x) => x.lastClassAt !== null)
    expect(rows.slice(0, firstDated).every((x) => x.lastClassAt === null)).toBe(true)
    expect(rows.slice(firstDated).every((x) => x.lastClassAt !== null)).toBe(true)
    const dates = rows.slice(firstDated).map((x) => x.lastClassAt?.getTime() ?? 0)
    expect([...dates].sort((x, y) => x - y)).toEqual(dates)
  })
})

describe('getDashboard: actividad reciente', () => {
  it('mezcla reservas y cobros, lo más nuevo primero, máximo 8', async () => {
    const now = '2072-03-01T15:00:00Z'
    const c = await seedCustomer(db.sql, 'Ana Reciente')
    await recordManualPayment(at('2072-02-28T10:00:00Z'), {
      actor: frontDeskActor,
      idempotencyKey: key(),
      customerId: c,
      package: PACK,
      method: 'qr',
    })
    await klass('2072-03-05T13:00:00Z', 'Reciente', [null, null, null, null, null, null, null, null, null])
    const d = await dash(now)
    expect(d.recent).toHaveLength(8)
    const times = d.recent.map((r) => r.at.getTime())
    expect([...times].sort((a, b) => b - a)).toEqual(times)
    expect(new Set(d.recent.map((r) => r.kind)).size).toBeGreaterThanOrEqual(1)
  })
})

describe('getDashboard: permisos', () => {
  const now = '2076-11-10T15:00:00Z'

  it('el cliente no ve el panel', async () => {
    await expect(dash(now, actorFor('x'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
  it('coach: ve la operación pero ni ingresos ni datos de créditos de clientes', async () => {
    const d = await dash(now, coachActor)
    expect(d.revenue).toBeNull()
    expect(d.attention.expiring).toBeNull()
    expect(d.attention.dormant).toBeNull()
    expect(d.recent.every((r) => r.kind === 'booking')).toBe(true)
  })
  it('recepción: ve créditos y cobros recientes, pero no los ingresos', async () => {
    const d = await dash(now, frontDeskActor)
    expect(d.revenue).toBeNull()
    expect(d.attention.expiring).not.toBeNull()
    expect(d.attention.dormant).not.toBeNull()
  })
  it('admin: ve ingresos', async () => {
    expect((await dash(now)).revenue).not.toBeNull()
  })
  it('rechaza una zona horaria inválida', async () => {
    await expect(
      getDashboard({ sql: db.sql, clock: fixedClock(new Date(now)) }, adminActor, {
        timezone: 'Marte/Olimpo',
      }),
    ).rejects.toBeInstanceOf(DomainError)
  })
})
