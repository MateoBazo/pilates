import { seedCustomer, startTestDatabase, type TestDatabase } from '@pilates/db/testing'
import { fixedClock } from '@pilates/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { processOutbox } from './outbox'

let db: TestDatabase
const NOW = new Date('2026-03-09T12:00:00Z')

beforeAll(async () => {
  db = await startTestDatabase()
})
afterAll(async () => {
  await db?.stop()
})

async function seedEvents(count: number): Promise<string[]> {
  const addresses: string[] = []
  for (let i = 0; i < count; i++) {
    const c = await seedCustomer(db.sql, `Cliente ${i}`)
    const email = `conc${i}-${Math.random().toString(36).slice(2)}@ejemplo.com`
    await db.sql`update customer set email = ${email} where id = ${c}`
    await db.sql`insert into outbox_event (id, kind, customer_id, payload, dedupe_key, next_attempt_at, created_at)
      values (${crypto.randomUUID()}, 'payment_recorded', ${c},
              ${db.sql.json({ packageName: 'Pack', credits: 4, amountCents: 28000, method: 'cash', expiresAt: '2026-05-01T00:00:00.000Z' })},
              ${`conc-${crypto.randomUUID()}`}, ${NOW}, ${NOW})`
    addresses.push(email)
  }
  return addresses
}

describe('concurrencia de la bandeja de salida', () => {
  it('6 workers a la vez con 30 avisos: cada aviso sale EXACTAMENTE una vez', async () => {
    const addresses = await seedEvents(30)
    const sentTo: string[] = []
    const slow = {
      async sendEmail(to: string) {
        await new Promise((r) => setTimeout(r, 15)) // da tiempo a que los demás workers compitan
        sentTo.push(to)
      },
    }
    const w = {
      sql: db.sql,
      clock: fixedClock(NOW),
      notifier: slow,
      studioName: 'PilatesBO',
      timezone: 'America/La_Paz',
    }
    await Promise.all(Array.from({ length: 6 }, () => processOutbox(w, { batchSize: 7 })))
    // Los lotes de 6×7 = 42 cubren los 30; si alguno quedó pendiente, otra pasada lo termina
    await processOutbox(w, { batchSize: 30 })
    const mine = sentTo.filter((a) => addresses.includes(a))
    expect(mine).toHaveLength(30)
    expect(new Set(mine).size).toBe(30)
  })

  it('si el envío es lento y llega un segundo worker, NO duplica (la reserva del aviso lo protege)', async () => {
    const addresses = await seedEvents(3)
    const sentTo: string[] = []
    const slow = {
      async sendEmail(to: string) {
        await new Promise((r) => setTimeout(r, 300))
        sentTo.push(to)
      },
    }
    const w = {
      sql: db.sql,
      clock: fixedClock(NOW),
      notifier: slow,
      studioName: 'PilatesBO',
      timezone: 'America/La_Paz',
    }
    const first = processOutbox(w, { batchSize: 50 })
    await new Promise((r) => setTimeout(r, 100))
    await processOutbox(w, { batchSize: 50 }) // llega mientras el primero aún está enviando
    await first
    expect(sentTo.filter((a) => addresses.includes(a)).sort()).toEqual([...addresses].sort())
  })
})
