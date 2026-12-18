import {
  seedCustomer,
  seedPurchase,
  seedResources,
  seedSession,
  startTestDatabase,
  type TestDatabase,
} from '@pilates/db/testing'
import { fixedClock } from '@pilates/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cancelBooking, reserveSeat } from './booking'
import { actorFor, adminActor } from './test-actors'

/**
 * Pruebas de concurrencia (STANDARDS §11.1): peticiones SIMULTÁNEAS contra Postgres real.
 * Cada prueba repite varias rondas con datos nuevos para detectar condiciones de carrera.
 */
const ROUNDS = 10
const NOW = new Date('2026-03-09T12:00:00Z')
const CLASS_START = new Date('2026-03-10T11:00:00Z')
const EXPIRY = new Date('2026-06-01T00:00:00Z')
const policy = { freeCancelHoursBefore: 6 }

let db: TestDatabase
let resources: string[]
const deps = () => ({ sql: db.sql, clock: fixedClock(NOW) })
let n = 0
const key = () => `c-${++n}`

beforeAll(async () => {
  db = await startTestDatabase()
  resources = await seedResources(db.sql, 10)
})
afterAll(async () => {
  await db?.stop()
})

const sum = async (customerId: string) => {
  const [r] = await db.sql<
    { s: string }[]
  >`select coalesce(sum(credits),0)::text as s from credit_ledger where customer_id = ${customerId}`
  return Number(r?.s)
}

describe('concurrencia', () => {
  it('20 clientes piden la MISMA camilla a la vez: gana exactamente 1 y los otros 19 no pierden crédito', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const sessionId = await seedSession(db.sql, CLASS_START)
      const customers = await Promise.all(
        Array.from({ length: 20 }, async () => {
          const id = await seedCustomer(db.sql)
          await seedPurchase(db.sql, id, 5, EXPIRY, NOW)
          return id
        }),
      )
      const results = await Promise.allSettled(
        customers.map((customerId) =>
          reserveSeat(deps(), {
            idempotencyKey: key(),
            customerId,
            actor: actorFor(customerId),
            sessionId,
            resourceId: resources[0] as string,
          }),
        ),
      )
      const ok = results.filter((r) => r.status === 'fulfilled')
      const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      expect(ok).toHaveLength(1)
      expect(failed).toHaveLength(19)
      for (const f of failed) expect(f.reason).toMatchObject({ code: 'BOOKING_RESOURCE_TAKEN' })

      const [active] =
        await db.sql`select count(*)::int as n from booking where session_id = ${sessionId} and status = 'confirmed'`
      expect(active?.n).toBe(1)
      const balances = await Promise.all(customers.map(sum))
      expect(balances.filter((b) => b === 4)).toHaveLength(1)
      expect(balances.filter((b) => b === 5)).toHaveLength(19)
    }
  })

  it('10 clientes ocupan las 10 camillas a la vez: las 10 reservas salen bien, sin duplicados', async () => {
    const sessionId = await seedSession(db.sql, CLASS_START)
    const customers = await Promise.all(
      Array.from({ length: 10 }, async () => {
        const id = await seedCustomer(db.sql)
        await seedPurchase(db.sql, id, 1, EXPIRY, NOW)
        return id
      }),
    )
    const results = await Promise.allSettled(
      customers.map((customerId, i) =>
        reserveSeat(deps(), {
          idempotencyKey: key(),
          customerId,
          actor: actorFor(customerId),
          sessionId,
          resourceId: resources[i] as string,
        }),
      ),
    )
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true)
    const [row] =
      await db.sql`select count(distinct resource_id)::int as n from booking where session_id = ${sessionId}`
    expect(row?.n).toBe(10)
  })

  it('un cliente con 1 solo crédito pide 8 clases distintas a la vez: se gasta 1 y el saldo nunca es negativo', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const customerId = await seedCustomer(db.sql)
      await seedPurchase(db.sql, customerId, 1, EXPIRY, NOW)
      const sessions = await Promise.all(
        Array.from({ length: 8 }, (_, i) => seedSession(db.sql, new Date(CLASS_START.getTime() + i * 3.6e6))),
      )
      const results = await Promise.allSettled(
        sessions.map((sessionId) =>
          reserveSeat(deps(), {
            idempotencyKey: key(),
            customerId,
            actor: actorFor(customerId),
            sessionId,
            resourceId: resources[1] as string,
          }),
        ),
      )
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      for (const r of results) {
        if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'CREDITS_INSUFFICIENT' })
      }
      expect(await sum(customerId)).toBe(0)
    }
  })

  it('el mismo cliente pide 5 camillas distintas de la misma clase a la vez: solo 1 entra y se cobra 1', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const customerId = await seedCustomer(db.sql)
      await seedPurchase(db.sql, customerId, 10, EXPIRY, NOW)
      const sessionId = await seedSession(db.sql, CLASS_START)
      const results = await Promise.allSettled(
        [0, 1, 2, 3, 4].map((i) =>
          reserveSeat(deps(), {
            idempotencyKey: key(),
            customerId,
            actor: actorFor(customerId),
            sessionId,
            resourceId: resources[i] as string,
          }),
        ),
      )
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      for (const r of results) {
        if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'BOOKING_ALREADY_BOOKED' })
      }
      expect(await sum(customerId)).toBe(9)
    }
  })

  it('la MISMA clave de idempotencia enviada 8 veces a la vez crea una sola reserva y cobra una vez', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const customerId = await seedCustomer(db.sql)
      await seedPurchase(db.sql, customerId, 5, EXPIRY, NOW)
      const sessionId = await seedSession(db.sql, CLASS_START)
      const input = {
        idempotencyKey: key(),
        customerId,
        actor: actorFor(customerId),
        sessionId,
        resourceId: resources[2] as string,
      }
      const results = await Promise.all(Array.from({ length: 8 }, () => reserveSeat(deps(), input)))
      expect(new Set(results.map((r) => r.bookingId)).size).toBe(1)
      expect(results.filter((r) => !r.replayed)).toHaveLength(1)
      expect(await sum(customerId)).toBe(4)
    }
  })

  it('cancelar la misma reserva 6 veces a la vez: una sola tiene éxito y el crédito se devuelve una vez', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const customerId = await seedCustomer(db.sql)
      await seedPurchase(db.sql, customerId, 5, EXPIRY, NOW)
      const sessionId = await seedSession(db.sql, CLASS_START)
      const { bookingId } = await reserveSeat(deps(), {
        idempotencyKey: key(),
        customerId,
        actor: actorFor(customerId),
        sessionId,
        resourceId: resources[3] as string,
      })
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, () => cancelBooking(deps(), { actor: adminActor, bookingId, policy })),
      )
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      for (const r of results) {
        if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'BOOKING_INVALID_TRANSITION' })
      }
      expect(await sum(customerId)).toBe(5)
    }
  })

  it('cancelar y reservar la misma camilla a la vez nunca deja dos activas ni créditos de más', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const sessionId = await seedSession(db.sql, CLASS_START)
      const a = await seedCustomer(db.sql)
      const b = await seedCustomer(db.sql)
      await seedPurchase(db.sql, a, 2, EXPIRY, NOW)
      await seedPurchase(db.sql, b, 2, EXPIRY, NOW)
      const { bookingId } = await reserveSeat(deps(), {
        idempotencyKey: key(),
        customerId: a,
        actor: actorFor(a),
        sessionId,
        resourceId: resources[4] as string,
      })
      await Promise.allSettled([
        cancelBooking(deps(), { actor: adminActor, bookingId, policy }),
        reserveSeat(deps(), {
          idempotencyKey: key(),
          customerId: b,
          actor: actorFor(b),
          sessionId,
          resourceId: resources[4] as string,
        }),
      ])
      const [act] =
        await db.sql`select count(*)::int as n from booking where session_id = ${sessionId} and resource_id = ${resources[4] as string} and status = 'confirmed'`
      expect(act?.n).toBeLessThanOrEqual(1)
      expect(await sum(a)).toBe(2) // a canceló a tiempo: recupera su crédito
      const bBooked = (await sum(b)) === 1
      expect([1, 2]).toContain(await sum(b))
      if (!bBooked) expect(await sum(b)).toBe(2) // si b no entró, no pagó
    }
  })
})

describe('el ledger sobrevive a la carga', () => {
  it('ninguna transacción concurrente dejó un lote con saldo negativo', async () => {
    const rows = await db.sql`select lot_id from credit_ledger group by lot_id having sum(credits) < 0`
    expect(rows).toHaveLength(0)
  })
})
