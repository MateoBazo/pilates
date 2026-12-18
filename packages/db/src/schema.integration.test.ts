import { randomUUID } from 'node:crypto'
import { bookingStatuses, occupiesSeat } from '@pilates/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from './migrate'
import {
  seedCustomer,
  seedPurchase,
  seedResources,
  seedSession,
  startTestDatabase,
  type TestDatabase,
} from './testing'

let db: TestDatabase
const sql = () => db.sql
const future = new Date('2030-01-01T11:00:00Z')

beforeAll(async () => {
  db = await startTestDatabase()
})
afterAll(async () => {
  await db?.stop()
})

async function insertBooking(
  sessionId: string,
  resourceId: string,
  customerId: string,
  status = 'confirmed',
) {
  const id = randomUUID()
  const heldUntil = status === 'held' ? new Date(future.getTime()) : null
  await sql()`insert into booking (id, session_id, resource_id, customer_id, status, held_until)
              values (${id}, ${sessionId}, ${resourceId}, ${customerId}, ${status}, ${heldUntil})`
  return id
}

/** Captura el error de Postgres como lo hace el código real: por SQLSTATE y constraint. */
async function pgFailure(p: Promise<unknown>): Promise<{ code?: string; constraint_name?: string }> {
  try {
    await p
  } catch (e) {
    return e as { code?: string; constraint_name?: string }
  }
  throw new Error('Se esperaba que la operación fallara')
}

describe('migraciones', () => {
  it('son idempotentes: correrlas de nuevo no aplica nada', async () => {
    expect(await migrate(sql())).toEqual([])
  })

  it('guardan timestamptz en UTC', async () => {
    const [row] = await sql()`select ('2026-01-15 07:00-04'::timestamptz at time zone 'UTC') as utc`
    expect((row?.utc as Date | undefined)?.toISOString()).toBe('2026-01-15T11:00:00.000Z')
  })
})

describe('constraints anti doble reserva (STANDARDS §5.2)', () => {
  it('una camilla no puede tener dos reservas activas en la misma clase', async () => {
    const [r1] = await twoResources()
    const session = await seedSession(sql(), future)
    const a = await seedCustomer(sql())
    const b = await seedCustomer(sql())
    await insertBooking(session, r1, a)
    const err = await pgFailure(insertBooking(session, r1, b))
    expect(err.code).toBe('23505')
    expect(err.constraint_name).toBe('booking_resource_active_uq')
  })

  it('un cliente no puede tener dos reservas activas en la misma clase', async () => {
    const [r1, r2] = await twoResources()
    const session = await seedSession(sql(), future)
    const a = await seedCustomer(sql())
    await insertBooking(session, r1, a)
    const err = await pgFailure(insertBooking(session, r2, a))
    expect(err.code).toBe('23505')
    expect(err.constraint_name).toBe('booking_customer_active_uq')
  })

  it('la misma camilla sí se puede usar en otra clase', async () => {
    const [r1] = await twoResources()
    const a = await seedCustomer(sql())
    await insertBooking(await seedSession(sql(), future), r1, a)
    await expect(
      insertBooking(await seedSession(sql(), new Date(future.getTime() + 3.6e6)), r1, a),
    ).resolves.toBeTruthy()
  })

  it.each(bookingStatuses)(
    'el índice único coincide con el dominio para el estado "%s": ocupa la camilla = occupiesSeat()',
    async (status) => {
      const [r1] = await twoResources()
      const session = await seedSession(sql(), future)
      const a = await seedCustomer(sql())
      const b = await seedCustomer(sql())
      await insertBooking(session, r1, a, status)
      const second = insertBooking(session, r1, b, 'confirmed')
      if (occupiesSeat(status)) {
        expect((await pgFailure(second)).code).toBe('23505')
      } else {
        await expect(second).resolves.toBeTruthy() // cancelled / expired liberan la camilla
      }
    },
  )

  it('rechaza un estado inexistente y un hold sin vencimiento', async () => {
    const [r1] = await twoResources()
    const session = await seedSession(sql(), future)
    const a = await seedCustomer(sql())
    expect((await pgFailure(insertBooking(session, r1, a, 'raro'))).code).toBe('23514')
    expect(
      (
        await pgFailure(sql()`insert into booking (session_id, resource_id, customer_id, status)
                              values (${session}, ${r1}, ${a}, 'held')`)
      ).code,
    ).toBe('23514')
  })
})

describe('credit_ledger (STANDARDS §5.5)', () => {
  it('es append-only: no admite UPDATE, DELETE ni TRUNCATE', async () => {
    const c = await seedCustomer(sql())
    await seedPurchase(sql(), c, 5, future, new Date())
    expect(
      (await pgFailure(sql()`update credit_ledger set credits = 99 where customer_id = ${c}`)).code,
    ).toBe('23001')
    expect((await pgFailure(sql()`delete from credit_ledger where customer_id = ${c}`)).code).toBe('23001')
    expect((await pgFailure(sql()`truncate credit_ledger`)).code).toBe('23001')
  })

  it('rechaza entradas mal formadas (espejo de validateEntry)', async () => {
    const c = await seedCustomer(sql())
    const bad = (
      kind: string,
      credits: number,
      extra: { exp?: Date | null; booking?: string | null; reason?: string | null },
    ) =>
      sql()`insert into credit_ledger (id, customer_id, lot_id, kind, credits, expires_at, booking_id, reason, occurred_at)
            values (${randomUUID()}, ${c}, ${randomUUID()}, ${kind}, ${credits}, ${extra.exp ?? null},
                    ${extra.booking ?? null}, ${extra.reason ?? null}, now())`
    expect((await pgFailure(bad('purchase', 0, { exp: future }))).code).toBe('23514')
    expect((await pgFailure(bad('purchase', 5, {}))).code).toBe('23514') // sin vencimiento
    expect((await pgFailure(bad('use', -1, {}))).code).toBe('23514') // sin reserva
    expect((await pgFailure(bad('use', 1, { booking: randomUUID() }))).code).toBe('23514')
    expect((await pgFailure(bad('adjustment', -1, {}))).code).toBe('23514') // sin motivo
    expect((await pgFailure(bad('regalo', 1, {}))).code).toBe('23514')
  })

  it('un lote no puede quedar con saldo negativo (red de seguridad)', async () => {
    const [r1] = await twoResources()
    const session = await seedSession(sql(), future)
    const c = await seedCustomer(sql())
    const lot = await seedPurchase(sql(), c, 1, future, new Date())
    const booking = await insertBooking(session, r1, c)
    const use = () =>
      sql()`insert into credit_ledger (id, customer_id, lot_id, kind, credits, booking_id, occurred_at)
            values (${randomUUID()}, ${c}, ${lot}, 'use', -1, ${booking}, now())`
    await use() // 1 → 0: ok
    const err = await pgFailure(use()) // 0 → −1: rechazado
    expect(err.code).toBe('23514')
    expect(err.constraint_name).toBe('credit_ledger_lot_not_negative')
  })
})

let cachedResources: string[] | undefined
async function twoResources(): Promise<[string, string]> {
  cachedResources ??= await seedResources(sql(), 2)
  return [cachedResources[0] as string, cachedResources[1] as string]
}
