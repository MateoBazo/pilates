import {
  seedCustomer,
  seedPurchase,
  seedResources,
  startTestDatabase,
  type TestDatabase,
} from '@pilates/db/testing'
import { fixedClock } from '@pilates/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { reserveSeat } from './booking'
import { cancelSession, createSession, createTemplate, materializeSessions } from './scheduling'
import { actorFor, adminActor } from './test-actors'

const NOW = new Date('2026-03-09T12:00:00Z')
const EXPIRY = new Date('2026-09-01T00:00:00Z')
const ROUNDS = 8

let db: TestDatabase
let resources: string[]
beforeAll(async () => {
  db = await startTestDatabase()
  resources = await seedResources(db.sql, 10)
})
afterAll(async () => {
  await db?.stop()
})
const deps = () => ({ sql: db.sql, clock: fixedClock(NOW) })
let k = 0
const key = () => `sc-${++k}`

describe('concurrencia de la agenda', () => {
  it('materializar el mismo mes 6 veces a la vez no duplica ninguna clase', async () => {
    for (let r = 0; r < ROUNDS; r++) {
      const db2 = await startTestDatabase()
      try {
        const d = { sql: db2.sql, clock: fixedClock(NOW) }
        await createTemplate(d, adminActor, {
          title: 'Lun',
          classTypeId: `t${r}`,
          weekday: 1,
          startTime: '07:00',
          durationMinutes: 50,
        })
        await createTemplate(d, adminActor, {
          title: 'Mié',
          classTypeId: `t${r}`,
          weekday: 3,
          startTime: '19:00',
          durationMinutes: 50,
        })
        const results = await Promise.all(
          Array.from({ length: 6 }, () =>
            materializeSessions(d, adminActor, {
              timezone: 'America/La_Paz',
              fromDate: '2026-03-10',
              toDate: '2026-04-30',
            }),
          ),
        )
        const [row] = await db2.sql<
          { n: number; d: number }[]
        >`select count(*)::int as n, count(distinct (template_id, starts_at))::int as d from class_session`
        expect(row?.n).toBe(row?.d) // ninguna repetida
        expect(row?.n).toBe(7 + 8) // miércoles (11, 18, 25… ) y lunes: las que quedan del 10/03 al 30/04
        expect(results.reduce((s, x) => s + x.created, 0)).toBe(row?.n) // cada clase la creó exactamente un proceso
      } finally {
        await db2.stop()
      }
    }
  }, 120_000)

  it('cancelar la clase mientras 12 personas intentan reservar: nunca queda una reserva activa en una clase cancelada, ni crédito de más', async () => {
    for (let r = 0; r < ROUNDS; r++) {
      const { sessionId } = await createSession(deps(), adminActor, {
        title: `Carrera ${r}`,
        classTypeId: 'reformer',
        startsAt: new Date(NOW.getTime() + 5 * 3_600_000),
        durationMinutes: 50,
      })
      const customers = await Promise.all(
        Array.from({ length: 12 }, async () => {
          const id = await seedCustomer(db.sql)
          await seedPurchase(db.sql, id, 2, EXPIRY, NOW)
          return id
        }),
      )
      const attempts = customers.map((customerId, i) =>
        reserveSeat(deps(), {
          actor: actorFor(customerId),
          idempotencyKey: key(),
          customerId,
          sessionId,
          resourceId: resources[i % 10] as string,
        }),
      )
      const results = await Promise.allSettled([
        ...attempts,
        cancelSession(deps(), adminActor, { sessionId, reason: 'Corte de luz' }),
      ])

      // El estado final es consistente sea cual sea el orden en que ganaron
      const [active] = await db.sql<
        { n: number }[]
      >`select count(*)::int as n from booking where session_id = ${sessionId} and status in ('held','confirmed','attended','no_show')`
      expect(active?.n).toBe(0)
      const cancel = results.at(-1)
      expect(cancel?.status).toBe('fulfilled')
      for (const x of results.slice(0, -1)) {
        if (x.status === 'rejected') {
          expect(['SESSION_CANCELLED', 'BOOKING_RESOURCE_TAKEN']).toContain(
            (x.reason as { code: string }).code,
          )
        }
      }
      // Todos terminan con sus 2 créditos: los que reservaron antes fueron reembolsados, el resto nunca pagó
      for (const id of customers) {
        const [s] = await db.sql<
          { s: string }[]
        >`select sum(credits)::text as s from credit_ledger where customer_id = ${id}`
        expect(Number(s?.s)).toBe(2)
      }
    }
  }, 120_000)

  it('dos cancelaciones simultáneas de la misma clase: una sola tiene efecto y los créditos se devuelven una vez', async () => {
    for (let r = 0; r < ROUNDS; r++) {
      const { sessionId } = await createSession(deps(), adminActor, {
        title: `Doble ${r}`,
        classTypeId: 'reformer',
        startsAt: new Date(NOW.getTime() + 5 * 3_600_000),
        durationMinutes: 50,
      })
      const customers: string[] = []
      for (let i = 0; i < 4; i++) {
        const id = await seedCustomer(db.sql)
        await seedPurchase(db.sql, id, 3, EXPIRY, NOW)
        await reserveSeat(deps(), {
          actor: actorFor(id),
          idempotencyKey: key(),
          customerId: id,
          sessionId,
          resourceId: resources[i] as string,
        })
        customers.push(id)
      }
      const results = await Promise.allSettled(
        [1, 2, 3].map(() => cancelSession(deps(), adminActor, { sessionId, reason: 'Feriado' })),
      )
      expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
      for (const x of results)
        if (x.status === 'rejected') expect(x.reason).toMatchObject({ code: 'SESSION_CANCELLED' })
      for (const id of customers) {
        const [s] = await db.sql<
          { s: string }[]
        >`select sum(credits)::text as s from credit_ledger where customer_id = ${id}`
        expect(Number(s?.s)).toBe(3)
      }
    }
  }, 120_000)

  const pending = async (p: Promise<unknown>, ms = 400) =>
    Promise.race([
      p.then(
        () => 'done',
        () => 'done',
      ),
      new Promise((r) => setTimeout(() => r('waiting'), ms)),
    ])

  it('DETERMINISTA: reservar espera a una cancelación de clase en curso y luego la ve cancelada', async () => {
    const { sessionId } = await createSession(deps(), adminActor, {
      title: 'Espera',
      classTypeId: 'reformer',
      startsAt: new Date(NOW.getTime() + 5 * 3_600_000),
      durationMinutes: 50,
    })
    const customerId = await seedCustomer(db.sql)
    await seedPurchase(db.sql, customerId, 2, EXPIRY, NOW)

    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    let locked!: () => void
    const lockedSignal = new Promise<void>((r) => (locked = r))
    // "La cancelación en curso": tiene la sesión bloqueada para escritura y todavía no confirmó.
    const cancelling = db.sql.begin(async (tx) => {
      await tx`select id from class_session where id = ${sessionId} for update`
      locked()
      await held
      await tx`update class_session set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x' where id = ${sessionId}`
    })
    await lockedSignal

    const attempt = reserveSeat(deps(), {
      actor: actorFor(customerId),
      idempotencyKey: key(),
      customerId,
      sessionId,
      resourceId: resources[0] as string,
    })
    expect(await pending(attempt)).toBe('waiting') // sin el lock de sesión leería "programada" y reservaría
    release()
    await cancelling
    await expect(attempt).rejects.toMatchObject({ code: 'SESSION_CANCELLED' })
    const [b] = await db.sql<
      { n: number }[]
    >`select count(*)::int as n from booking where session_id = ${sessionId}`
    expect(b?.n).toBe(0)
  })

  it('DETERMINISTA: cancelar la clase espera a una reserva en curso y también la cancela y reembolsa', async () => {
    const { sessionId } = await createSession(deps(), adminActor, {
      title: 'Espera 2',
      classTypeId: 'reformer',
      startsAt: new Date(NOW.getTime() + 5 * 3_600_000),
      durationMinutes: 50,
    })
    const customerId = await seedCustomer(db.sql)
    const lotId = await seedPurchase(db.sql, customerId, 2, EXPIRY, NOW)

    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    let locked!: () => void
    const lockedSignal = new Promise<void>((r) => (locked = r))
    const bookingId = crypto.randomUUID()
    // "La reserva en curso": igual que reserveSeat, toma la sesión en compartido, inserta y aún no confirma.
    const reserving = db.sql.begin(async (tx) => {
      await tx`select id from class_session where id = ${sessionId} for share`
      await tx`insert into booking (id, session_id, resource_id, customer_id, status) values (${bookingId}, ${sessionId}, ${resources[1] as string}, ${customerId}, 'confirmed')`
      await tx`insert into credit_ledger (id, customer_id, lot_id, kind, credits, booking_id, occurred_at) values (${crypto.randomUUID()}, ${customerId}, ${lotId}, 'use', -1, ${bookingId}, ${NOW})`
      locked()
      await held
    })
    await lockedSignal

    const cancel = cancelSession(deps(), adminActor, { sessionId, reason: 'Feriado' })
    expect(await pending(cancel)).toBe('waiting') // sin el lock exclusivo, cancelaría sin ver la reserva
    release()
    await reserving
    await expect(cancel).resolves.toEqual({ cancelledBookings: 1, refundedCredits: 1 })
    const [s] = await db.sql<
      { s: string }[]
    >`select sum(credits)::text as s from credit_ledger where customer_id = ${customerId}`
    expect(Number(s?.s)).toBe(2)
    const [st] = await db.sql<{ status: string }[]>`select status from booking where id = ${bookingId}`
    expect(st?.status).toBe('cancelled')
  })
})
