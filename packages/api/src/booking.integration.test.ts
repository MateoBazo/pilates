import { loadLedger } from '@pilates/db'
import {
  seedCustomer,
  seedPurchase,
  seedResources,
  seedSession,
  startTestDatabase,
  type TestDatabase,
} from '@pilates/db/testing'
import { type Clock, fixedClock } from '@pilates/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cancelBooking, reserveSeat } from './booking'
import { actorFor, adminActor } from './test-actors'

let db: TestDatabase
let resources: string[]
const policy = { freeCancelHoursBefore: 6 }
const NOW = new Date('2026-03-09T12:00:00Z')
const CLASS_START = new Date('2026-03-10T11:00:00Z') // ~23 h después
const LOT_EXPIRY = new Date('2026-06-01T00:00:00Z')

beforeAll(async () => {
  db = await startTestDatabase()
  resources = await seedResources(db.sql, 10)
})
afterAll(async () => {
  await db?.stop()
})

const deps = (clock: Clock = fixedClock(NOW)) => ({ sql: db.sql, clock })
let keyN = 0
const key = () => `k-${++keyN}`

async function setup(credits = 5) {
  const customerId = await seedCustomer(db.sql)
  const sessionId = await seedSession(db.sql, CLASS_START)
  const lotId = credits > 0 ? await seedPurchase(db.sql, customerId, credits, LOT_EXPIRY, NOW) : ''
  return { customerId, sessionId, lotId }
}

const balanceOf = async (customerId: string) => {
  const [r] = await db.sql<
    { s: string }[]
  >`select coalesce(sum(credits),0)::text as s from credit_ledger where customer_id = ${customerId}`
  return Number(r?.s)
}

describe('reserveSeat', () => {
  it('reserva una camilla y descuenta exactamente 1 crédito', async () => {
    const { customerId, sessionId } = await setup(5)
    const res = await reserveSeat(deps(), {
      idempotencyKey: key(),
      customerId,
      actor: actorFor(customerId),
      sessionId,
      resourceId: resources[0] as string,
    })
    expect(res.replayed).toBe(false)
    const [b] = await db.sql`select status from booking where id = ${res.bookingId}`
    expect(b?.status).toBe('confirmed')
    expect(await balanceOf(customerId)).toBe(4)
  })

  it('sin créditos: CREDITS_INSUFFICIENT y no queda nada guardado', async () => {
    const { customerId, sessionId } = await setup(0)
    await expect(
      reserveSeat(deps(), {
        idempotencyKey: key(),
        customerId,
        actor: actorFor(customerId),
        sessionId,
        resourceId: resources[0] as string,
      }),
    ).rejects.toMatchObject({ code: 'CREDITS_INSUFFICIENT' })
    const [n] = await db.sql`select count(*)::int as n from booking where customer_id = ${customerId}`
    expect(n?.n).toBe(0)
  })

  it('con créditos vencidos no se puede reservar', async () => {
    const { customerId, sessionId } = await setup(5)
    const late = fixedClock(new Date('2026-06-02T00:00:00Z'))
    const futureSession = await seedSession(db.sql, new Date('2026-06-05T11:00:00Z'))
    await expect(
      reserveSeat(deps(late), {
        idempotencyKey: key(),
        customerId,
        actor: actorFor(customerId),
        sessionId: futureSession,
        resourceId: resources[0] as string,
      }),
    ).rejects.toMatchObject({ code: 'CREDITS_INSUFFICIENT' })
    void sessionId
  })

  it('no se reserva una clase que ya empezó', async () => {
    const { customerId, sessionId } = await setup(5)
    await expect(
      reserveSeat(deps(fixedClock(CLASS_START)), {
        idempotencyKey: key(),
        customerId,
        actor: actorFor(customerId),
        sessionId,
        resourceId: resources[0] as string,
      }),
    ).rejects.toMatchObject({ code: 'BOOKING_SESSION_STARTED' })
  })

  it('camilla ocupada: BOOKING_RESOURCE_TAKEN y el segundo cliente NO pierde crédito', async () => {
    const a = await setup(5)
    const customerB = await seedCustomer(db.sql)
    await seedPurchase(db.sql, customerB, 3, LOT_EXPIRY, NOW)
    await reserveSeat(deps(), {
      idempotencyKey: key(),
      customerId: a.customerId,
      actor: actorFor(a.customerId),
      sessionId: a.sessionId,
      resourceId: resources[1] as string,
    })
    await expect(
      reserveSeat(deps(), {
        idempotencyKey: key(),
        customerId: customerB,
        actor: actorFor(customerB),
        sessionId: a.sessionId,
        resourceId: resources[1] as string,
      }),
    ).rejects.toMatchObject({ code: 'BOOKING_RESOURCE_TAKEN' })
    expect(await balanceOf(customerB)).toBe(3)
  })

  it('un cliente no puede reservar dos camillas en la misma clase', async () => {
    const { customerId, sessionId } = await setup(5)
    await reserveSeat(deps(), {
      idempotencyKey: key(),
      customerId,
      actor: actorFor(customerId),
      sessionId,
      resourceId: resources[2] as string,
    })
    await expect(
      reserveSeat(deps(), {
        idempotencyKey: key(),
        customerId,
        actor: actorFor(customerId),
        sessionId,
        resourceId: resources[3] as string,
      }),
    ).rejects.toMatchObject({ code: 'BOOKING_ALREADY_BOOKED' })
    expect(await balanceOf(customerId)).toBe(4)
  })

  it('clase o cliente inexistentes', async () => {
    const { customerId, sessionId } = await setup(5)
    const ghost = '00000000-0000-4000-8000-000000000000'
    await expect(
      reserveSeat(deps(), {
        idempotencyKey: key(),
        customerId,
        actor: actorFor(customerId),
        sessionId: ghost,
        resourceId: resources[0] as string,
      }),
    ).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
    await expect(
      reserveSeat(deps(), {
        idempotencyKey: key(),
        customerId: ghost,
        actor: actorFor(ghost),
        sessionId,
        resourceId: resources[0] as string,
      }),
    ).rejects.toMatchObject({ code: 'CUSTOMER_NOT_FOUND' })
  })

  it('idempotencia: repetir con la misma clave devuelve la misma reserva y cobra una sola vez', async () => {
    const { customerId, sessionId } = await setup(5)
    const input = {
      idempotencyKey: key(),
      customerId,
      actor: actorFor(customerId),
      sessionId,
      resourceId: resources[4] as string,
    }
    const first = await reserveSeat(deps(), input)
    const second = await reserveSeat(deps(), input)
    expect(second).toEqual({ bookingId: first.bookingId, replayed: true })
    expect(await balanceOf(customerId)).toBe(4)
  })

  it('una clave de otro cliente no se puede reutilizar', async () => {
    const a = await setup(5)
    const b = await setup(5)
    const k = key()
    await reserveSeat(deps(), {
      idempotencyKey: k,
      customerId: a.customerId,
      actor: actorFor(a.customerId),
      sessionId: a.sessionId,
      resourceId: resources[5] as string,
    })
    await expect(
      reserveSeat(deps(), {
        idempotencyKey: k,
        customerId: b.customerId,
        actor: actorFor(b.customerId),
        sessionId: b.sessionId,
        resourceId: resources[6] as string,
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' })
  })

  it('un intento fallido no consume la clave: se puede reintentar con la misma', async () => {
    const a = await setup(5)
    const b = await setup(5)
    await reserveSeat(deps(), {
      idempotencyKey: key(),
      customerId: a.customerId,
      actor: actorFor(a.customerId),
      sessionId: a.sessionId,
      resourceId: resources[7] as string,
    })
    const k = key()
    const attempt = {
      idempotencyKey: k,
      customerId: b.customerId,
      actor: actorFor(b.customerId),
      sessionId: a.sessionId,
      resourceId: resources[7] as string,
    }
    await expect(reserveSeat(deps(), attempt)).rejects.toMatchObject({ code: 'BOOKING_RESOURCE_TAKEN' })
    await expect(
      reserveSeat(deps(), { ...attempt, resourceId: resources[8] as string }),
    ).resolves.toMatchObject({ replayed: false })
  })
})

describe('cancelBooking', () => {
  async function booked(credits = 5) {
    const s = await setup(credits)
    const { bookingId } = await reserveSeat(deps(), {
      idempotencyKey: key(),
      customerId: s.customerId,
      actor: actorFor(s.customerId),
      sessionId: s.sessionId,
      resourceId: resources[9] as string,
    })
    return { ...s, bookingId }
  }

  it('a tiempo: devuelve el crédito al mismo lote y libera la camilla', async () => {
    const { customerId, sessionId, bookingId, lotId } = await booked()
    expect(await balanceOf(customerId)).toBe(4)
    expect(await cancelBooking(deps(), { actor: adminActor, bookingId, policy })).toEqual({
      outcome: 'refund',
    })
    expect(await balanceOf(customerId)).toBe(5)
    const refund =
      await db.sql`select lot_id from credit_ledger where booking_id = ${bookingId} and kind = 'refund'`
    expect(refund.map((r) => r.lot_id)).toEqual([lotId])
    // la camilla queda libre para otro cliente
    const other = await seedCustomer(db.sql)
    await seedPurchase(db.sql, other, 1, LOT_EXPIRY, NOW)
    await expect(
      reserveSeat(deps(), {
        idempotencyKey: key(),
        customerId: other,
        actor: actorFor(other),
        sessionId,
        resourceId: resources[9] as string,
      }),
    ).resolves.toMatchObject({ replayed: false })
  })

  it('tarde (dentro de las 6 h): cancela pero NO devuelve el crédito', async () => {
    const { customerId, bookingId } = await booked()
    const lateClock = fixedClock(new Date('2026-03-10T08:00:00Z')) // 3 h antes
    expect(await cancelBooking(deps(lateClock), { actor: adminActor, bookingId, policy })).toEqual({
      outcome: 'forfeit',
    })
    expect(await balanceOf(customerId)).toBe(4)
    const [b] = await db.sql`select status from booking where id = ${bookingId}`
    expect(b?.status).toBe('cancelled')
  })

  it('justo en el límite de 6 h sí devuelve el crédito', async () => {
    const { customerId, bookingId } = await booked()
    const edge = fixedClock(new Date('2026-03-10T05:00:00Z'))
    expect((await cancelBooking(deps(edge), { actor: adminActor, bookingId, policy })).outcome).toBe('refund')
    expect(await balanceOf(customerId)).toBe(5)
  })

  it('cancelar dos veces: la segunda falla y el crédito no se devuelve dos veces', async () => {
    const { customerId, bookingId } = await booked()
    await cancelBooking(deps(), { actor: adminActor, bookingId, policy })
    await expect(cancelBooking(deps(), { actor: adminActor, bookingId, policy })).rejects.toMatchObject({
      code: 'BOOKING_INVALID_TRANSITION',
    })
    expect(await balanceOf(customerId)).toBe(5)
  })

  it('reserva inexistente y clase ya empezada', async () => {
    await expect(
      cancelBooking(deps(), { actor: adminActor, bookingId: '00000000-0000-4000-8000-000000000000', policy }),
    ).rejects.toMatchObject({ code: 'BOOKING_NOT_FOUND' })
    const { bookingId } = await booked()
    await expect(
      cancelBooking(deps(fixedClock(CLASS_START)), { actor: adminActor, bookingId, policy }),
    ).rejects.toMatchObject({
      code: 'BOOKING_SESSION_STARTED',
    })
  })

  it('el saldo del ledger leído por el dominio coincide con la suma SQL', async () => {
    const { customerId } = await booked()
    const entries = await db.sql.begin((tx) => loadLedger(tx, customerId))
    expect(entries.reduce((s, e) => s + e.credits, 0)).toBe(await balanceOf(customerId))
  })
})
