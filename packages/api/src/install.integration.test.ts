import { fileURLToPath } from 'node:url'
import { installResources } from '@pilates/db'
import { seedCustomer, seedSession, startTestDatabase, type TestDatabase } from '@pilates/db/testing'
import { fixedClock } from '@pilates/domain'
import { loadStudio, packageExpiry, resourcesFromConfig } from '@pilates/studio'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cancelBooking, reserveSeat } from './booking'
import { actorFor, adminActor } from './test-actors'

/**
 * E2E #9 (STANDARDS §11.4): instalación nueva de punta a punta, dirigida SOLO por la configuración
 * del estudio: migrar → sembrar camillas → comprar paquete → reservar → cancelar con su política.
 */
const studiosDir = fileURLToPath(new URL('../../../studios', import.meta.url))
let db: TestDatabase

beforeAll(async () => {
  db = await startTestDatabase()
})
afterAll(async () => {
  await db?.stop()
})

describe('instalación de PilatesBO desde su configuración', () => {
  it('siembra exactamente 10 camillas y es idempotente', async () => {
    const { config } = await loadStudio(studiosDir, 'pilates-bo')
    const resources = resourcesFromConfig(config)
    expect(await installResources(db.sql, resources)).toBe(10)
    expect(await installResources(db.sql, resources)).toBe(0)
    const [row] = await db.sql`select count(*)::int as n from resource`
    expect(row?.n).toBe(10)
  })

  it('un cliente compra el paquete de 8, reserva y cancela según la política del estudio', async () => {
    const { config } = await loadStudio(studiosDir, 'pilates-bo')
    const pack = config.packages.find((p) => p.id === 'pack-8')
    if (!pack) throw new Error('el paquete pack-8 debe existir en la config de ejemplo')

    const now = new Date('2026-03-09T12:00:00Z')
    const customerId = await seedCustomer(db.sql, 'Cliente PilatesBO')
    const lotId = crypto.randomUUID()
    await db.sql`insert into credit_ledger (id, customer_id, lot_id, kind, credits, expires_at, occurred_at)
                 values (${crypto.randomUUID()}, ${customerId}, ${lotId}, 'purchase', ${pack.credits},
                         ${packageExpiry(pack.validityDays, now)}, ${now})`

    const sessionId = await seedSession(db.sql, new Date('2026-03-10T11:00:00Z'))
    const [first] = await db.sql<{ id: string }[]>`select id from resource where position = 1`
    const deps = { sql: db.sql, clock: fixedClock(now) }

    const { bookingId } = await reserveSeat(deps, {
      idempotencyKey: 'install-1',
      customerId,
      actor: actorFor(customerId),
      sessionId,
      resourceId: first?.id as string,
    })
    const balance = async () => {
      const [r] = await db.sql<
        { s: string }[]
      >`select sum(credits)::text as s from credit_ledger where customer_id = ${customerId}`
      return Number(r?.s)
    }
    expect(await balance()).toBe(pack.credits - 1)

    // La política sale de la configuración del estudio (6 h): 23 h antes → se devuelve el crédito.
    const out = await cancelBooking(deps, {
      actor: adminActor,
      bookingId,
      policy: { freeCancelHoursBefore: config.policies.freeCancelHoursBefore },
    })
    expect(out.outcome).toBe('refund')
    expect(await balance()).toBe(pack.credits)
  })
})
