import { loadLedger } from '@pilates/db'
import { seedCustomer, startTestDatabase, type TestDatabase } from '@pilates/db/testing'
import { balance, type DomainError, fixedClock } from '@pilates/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { recordManualPayment, voidPayment } from './payments'
import { adminActor, frontDeskActor } from './test-actors'

let db: TestDatabase
const NOW = new Date('2026-03-09T12:00:00Z')
const deps = () => ({ sql: db.sql, clock: fixedClock(NOW) })
const PACK = { id: 'pack-8', name: 'Pack 8', credits: 8, priceCents: 48000, validityDays: 60 }

beforeAll(async () => {
  db = await startTestDatabase()
})
afterAll(async () => {
  await db?.stop()
})

const credits = async (c: string) => balance(await db.sql.begin((tx) => loadLedger(tx, c)), NOW)
const pay = (customerId: string, idempotencyKey: string) =>
  recordManualPayment(deps(), {
    actor: frontDeskActor,
    idempotencyKey,
    customerId,
    package: PACK,
    method: 'cash',
  })

describe('concurrencia de pagos', () => {
  it('20 clics simultáneos con la MISMA clave acreditan UNA sola vez', async () => {
    const c = await seedCustomer(db.sql)
    const rs = await Promise.all(Array.from({ length: 20 }, () => pay(c, 'misma-clave-123')))
    expect(new Set(rs.map((r) => r.paymentId)).size).toBe(1)
    expect(rs.filter((r) => !r.replayed)).toHaveLength(1)
    expect(await credits(c)).toBe(8)
    expect(await db.sql`select 1 from payment where customer_id = ${c}`).toHaveLength(1)
  })

  it('10 cobros distintos a la vez se suman todos, sin perder ninguno', async () => {
    const c = await seedCustomer(db.sql)
    await Promise.all(Array.from({ length: 10 }, (_, i) => pay(c, `clave-distinta-${i}-xx`)))
    expect(await credits(c)).toBe(80)
  })

  it('anular el mismo pago 8 veces en paralelo resta UNA sola vez', async () => {
    const c = await seedCustomer(db.sql)
    await pay(c, 'para-anular-123')
    await pay(c, 'para-conservar-123')
    const [p] = await db.sql<
      { id: string }[]
    >`select id from payment where customer_id = ${c} and idempotency_key = 'para-anular-123'`
    const rs = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        voidPayment(deps(), { actor: adminActor, paymentId: p?.id as string, reason: 'Error' }),
      ),
    )
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    for (const r of rs) {
      if (r.status === 'rejected') expect((r.reason as DomainError).code).toBe('PAYMENT_ALREADY_VOIDED')
    }
    expect(await credits(c)).toBe(8)
  })

  /** Mantiene el bloqueo del cliente en una transacción abierta y comprueba que `op` ESPERA hasta soltarlo. */
  async function waitsForCustomerLock(customerId: string, op: () => Promise<unknown>) {
    let release!: () => void
    const held = new Promise<void>((r) => {
      release = r
    })
    let locked!: () => void
    const isLocked = new Promise<void>((r) => {
      locked = r
    })
    const holder = db.sql.begin(async (tx) => {
      await tx`select id from customer where id = ${customerId} for update`
      locked()
      await held
    })
    await isLocked
    let done = false
    const pending = op().finally(() => {
      done = true
    })
    await new Promise((r) => setTimeout(r, 400))
    const waited = !done
    release()
    await holder
    await pending
    return waited
  }

  it('cobrar espera a que termine otra operación del MISMO cliente (orden de locks)', async () => {
    const c = await seedCustomer(db.sql)
    expect(await waitsForCustomerLock(c, () => pay(c, 'espera-cobro-123'))).toBe(true)
    expect(await credits(c)).toBe(8)
  })

  it('anular espera a que termine otra operación del MISMO cliente', async () => {
    const c = await seedCustomer(db.sql)
    const { paymentId } = await pay(c, 'espera-anular-123')
    expect(
      await waitsForCustomerLock(c, () =>
        voidPayment(deps(), { actor: adminActor, paymentId, reason: 'Error' }),
      ),
    ).toBe(true)
    expect(await credits(c)).toBe(0)
  })

  it('el cobro de un cliente NO espera al bloqueo de otro', async () => {
    const a = await seedCustomer(db.sql)
    const b = await seedCustomer(db.sql)
    expect(await waitsForCustomerLock(a, () => pay(b, 'otro-cliente-123'))).toBe(false)
  })
})
