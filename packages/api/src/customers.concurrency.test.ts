import { loadLedger } from '@pilates/db'
import { seedCustomer, seedPurchase, startTestDatabase, type TestDatabase } from '@pilates/db/testing'
import { balance, type DomainError, fixedClock } from '@pilates/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adjustCredits } from './customers'
import { adminActor } from './test-actors'

let db: TestDatabase
const NOW = new Date('2026-03-09T12:00:00Z')
const deps = () => ({ sql: db.sql, clock: fixedClock(NOW) })
const credits = async (c: string) => balance(await db.sql.begin((tx) => loadLedger(tx, c)), NOW)
const adjust = (customerId: string, delta: number, idempotencyKey: string) =>
  adjustCredits(deps(), {
    actor: adminActor,
    customerId,
    delta,
    reason: 'Prueba de concurrencia',
    idempotencyKey,
  })

beforeAll(async () => {
  db = await startTestDatabase()
})
afterAll(async () => {
  await db?.stop()
})

describe('concurrencia de ajustes', () => {
  it('20 envíos simultáneos con la MISMA clave aplican UNA sola vez', async () => {
    const c = await seedCustomer(db.sql)
    const rs = await Promise.all(Array.from({ length: 20 }, () => adjust(c, 5, 'misma-clave-ajuste')))
    expect(rs.filter((r) => !r.replayed)).toHaveLength(1)
    expect(await credits(c)).toBe(5)
  })

  it('10 descuentos de 1 a la vez sobre 6 créditos: exactamente 6 funcionan y el saldo nunca es negativo', async () => {
    const c = await seedCustomer(db.sql)
    await seedPurchase(db.sql, c, 6, new Date(NOW.getTime() + 30 * 86_400_000), NOW)
    const rs = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) => adjust(c, -1, `descuento-${i}-xxxxx`)),
    )
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(6)
    for (const r of rs) {
      if (r.status === 'rejected') expect((r.reason as DomainError).code).toBe('CREDITS_INSUFFICIENT')
    }
    expect(await credits(c)).toBe(0)
  })
})
