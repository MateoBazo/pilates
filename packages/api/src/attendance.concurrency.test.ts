import {
  seedCustomer,
  seedPurchase,
  seedResources,
  seedSession,
  startTestDatabase,
  type TestDatabase,
} from '@pilates/db/testing'
import { DomainError, fixedClock } from '@pilates/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { markAttendance } from './attendance'
import { cancelBooking, reserveSeat } from './booking'
import { actorFor, frontDeskActor } from './test-actors'

let db: TestDatabase
let resources: string[]
let next = 0
const BOOKED_AT = new Date('2026-03-09T12:00:00Z')
const START = new Date('2026-03-10T11:00:00Z')
const DURING = new Date('2026-03-10T11:10:00Z')

beforeAll(async () => {
  db = await startTestDatabase()
  resources = await seedResources(db.sql, 10)
  next = 0
})
afterAll(async () => {
  await db?.stop()
})

async function booked() {
  const resource = resources[next++ % 10]
  const customerId = await seedCustomer(db.sql)
  await seedPurchase(db.sql, customerId, 2, new Date('2026-06-01T00:00:00Z'), BOOKED_AT)
  const sessionId = await seedSession(db.sql, START)
  const { bookingId } = await reserveSeat(
    { sql: db.sql, clock: fixedClock(BOOKED_AT) },
    {
      actor: actorFor(customerId),
      idempotencyKey: `c-${Math.random()}`,
      customerId,
      sessionId,
      resourceId: resource as string,
    },
  )
  return { customerId, bookingId }
}

describe('concurrencia de asistencia', () => {
  it('15 marcas iguales a la vez: una cambia, el resto son no-op', async () => {
    const { bookingId } = await booked()
    const d = { sql: db.sql, clock: fixedClock(DURING) }
    const rs = await Promise.all(
      Array.from({ length: 15 }, () =>
        markAttendance(d, { actor: frontDeskActor, bookingId, attended: true }),
      ),
    )
    expect(rs.filter((r) => r.changed)).toHaveLength(1)
    expect([...new Set(rs.map((r) => r.status))]).toEqual(['attended'])
  })

  it('marcar y cancelar a la vez: gana uno solo y el crédito queda coherente', async () => {
    for (let i = 0; i < 6; i++) {
      const { bookingId, customerId } = await booked()
      // La clase ya empezó (DURING), pero cancelar tarde pierde el crédito: ahí la política decide, no la carrera.
      const d = { sql: db.sql, clock: fixedClock(DURING) }
      const [m, c] = await Promise.allSettled([
        markAttendance(d, { actor: frontDeskActor, bookingId, attended: true }),
        cancelBooking(d, { actor: actorFor(customerId), bookingId, policy: { freeCancelHoursBefore: 6 } }),
      ])
      const [row] = await db.sql`select status from booking where id = ${bookingId}`
      const [bal] =
        await db.sql`select coalesce(sum(credits),0)::int as s from credit_ledger where customer_id = ${customerId}`
      if (row?.status === 'attended') {
        expect(m.status).toBe('fulfilled')
        expect(c.status).toBe('rejected')
        expect((c as PromiseRejectedResult).reason).toBeInstanceOf(DomainError)
        expect(bal?.s).toBe(1)
      } else {
        expect(row?.status).toBe('cancelled')
        expect(m.status).toBe('rejected')
        expect(bal?.s).toBe(1) // cancelación tardía: el crédito no vuelve
      }
    }
  })

  it('marcar ESPERA si otra operación tiene bloqueada la reserva, y luego ve el estado ya cambiado', async () => {
    const { bookingId } = await booked()
    let release!: () => void
    const held = new Promise<void>((r) => {
      release = r
    })
    let locked!: () => void
    const isLocked = new Promise<void>((r) => {
      locked = r
    })
    const holder = db.sql.begin(async (tx) => {
      await tx`select id from booking where id = ${bookingId} for update`
      // Otra operación (p. ej. otro dispositivo) marca «no vino» mientras tiene el bloqueo
      await tx`update booking set status = 'no_show', attendance_marked_by = 'otro', attendance_marked_at = now() where id = ${bookingId}`
      locked()
      await held
    })
    await isLocked
    let done = false
    const pending = markAttendance(
      { sql: db.sql, clock: fixedClock(DURING) },
      { actor: frontDeskActor, bookingId, attended: false },
    ).finally(() => {
      done = true
    })
    await new Promise((r) => setTimeout(r, 400))
    expect(done).toBe(false) // sigue esperando el bloqueo
    release()
    await holder
    // Al entrar ve «no_show» ya confirmado por la otra operación: no-op, no pisa la marca anterior
    expect(await pending).toEqual({ status: 'no_show', changed: false })
    const [b] = await db.sql`select attendance_marked_by from booking where id = ${bookingId}`
    expect(b?.attendance_marked_by).toBe('otro')
  })
})
