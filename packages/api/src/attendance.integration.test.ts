import {
  seedCustomer,
  seedPurchase,
  seedResources,
  seedSession,
  startTestDatabase,
  type TestDatabase,
} from '@pilates/db/testing'
import { type Clock, DomainError, fixedClock } from '@pilates/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { markAttendance } from './attendance'
import { cancelBooking, reserveSeat } from './booking'
import { cancelSession } from './scheduling'
import { actorFor, adminActor, coachActor, frontDeskActor } from './test-actors'

let db: TestDatabase
let resources: string[]
const BOOKED_AT = new Date('2026-03-09T12:00:00Z')
const START = new Date('2026-03-10T11:00:00Z')
const DURING = new Date('2026-03-10T11:10:00Z')
const deps = (clock: Clock = fixedClock(DURING)) => ({ sql: db.sql, clock })
let n = 0
const key = () => `k-${++n}`
let seat = 0

beforeAll(async () => {
  db = await startTestDatabase()
  resources = await seedResources(db.sql, 10)
})
afterAll(async () => {
  await db?.stop()
})

/** Cliente con crédito y una reserva confirmada en una clase que empieza a las START. */
async function booked() {
  const customerId = await seedCustomer(db.sql)
  await seedPurchase(db.sql, customerId, 3, new Date('2026-06-01T00:00:00Z'), BOOKED_AT)
  const sessionId = await seedSession(db.sql, START)
  const { bookingId } = await reserveSeat(deps(fixedClock(BOOKED_AT)), {
    actor: actorFor(customerId),
    idempotencyKey: key(),
    customerId,
    sessionId,
    resourceId: resources[seat++ % 10] as string,
  })
  return { customerId, sessionId, bookingId }
}
const status = async (id: string) => (await db.sql`select status from booking where id = ${id}`)[0]?.status
const credits = async (c: string) =>
  Number(
    (await db.sql`select coalesce(sum(credits),0)::text as s from credit_ledger where customer_id = ${c}`)[0]
      ?.s,
  )
const code = async (p: Promise<unknown>) => {
  try {
    await p
    return 'OK'
  } catch (e) {
    return e instanceof DomainError ? e.code : `OTRO: ${String(e)}`
  }
}

describe('markAttendance', () => {
  it.each([
    ['recepción', frontDeskActor],
    ['coach', coachActor],
    ['admin', adminActor],
  ])('%s marca asistencia y queda quién y cuándo', async (_n, actor) => {
    const { bookingId } = await booked()
    expect(await markAttendance(deps(), { actor, bookingId, attended: true })).toEqual({
      status: 'attended',
      changed: true,
    })
    expect(await status(bookingId)).toBe('attended')
    const [b] =
      await db.sql`select attendance_marked_by, attendance_marked_at from booking where id = ${bookingId}`
    expect(b?.attendance_marked_by).toBe(actor.userId)
    expect(new Date(b?.attendance_marked_at).getTime()).toBe(DURING.getTime())
  })

  it('«no vino» deja el crédito consumido (no se devuelve)', async () => {
    const { bookingId, customerId } = await booked()
    await markAttendance(deps(), { actor: frontDeskActor, bookingId, attended: false })
    expect(await status(bookingId)).toBe('no_show')
    expect(await credits(customerId)).toBe(2)
  })

  it('marcar lo mismo dos veces es inofensivo (changed=false) y no cambia quién marcó', async () => {
    const { bookingId } = await booked()
    await markAttendance(deps(), { actor: frontDeskActor, bookingId, attended: true })
    const again = await markAttendance(deps(), { actor: adminActor, bookingId, attended: true })
    expect(again).toEqual({ status: 'attended', changed: false })
    const [b] = await db.sql`select attendance_marked_by from booking where id = ${bookingId}`
    expect(b?.attendance_marked_by).toBe(frontDeskActor.userId)
  })

  it('se puede corregir una marca equivocada en ambos sentidos, sin mover créditos', async () => {
    const { bookingId, customerId } = await booked()
    await markAttendance(deps(), { actor: coachActor, bookingId, attended: false })
    await markAttendance(deps(), { actor: coachActor, bookingId, attended: true })
    expect(await status(bookingId)).toBe('attended')
    await markAttendance(deps(), { actor: coachActor, bookingId, attended: false })
    expect(await status(bookingId)).toBe('no_show')
    expect(await credits(customerId)).toBe(2)
  })

  it('no se puede marcar antes de que empiece la clase', async () => {
    const { bookingId } = await booked()
    const early = fixedClock(new Date(START.getTime() - 1000))
    expect(
      await code(markAttendance(deps(early), { actor: frontDeskActor, bookingId, attended: true })),
    ).toBe('ATTENDANCE_TOO_EARLY')
    expect(await status(bookingId)).toBe('confirmed')
    // justo a la hora de inicio sí
    await markAttendance(deps(fixedClock(START)), { actor: frontDeskActor, bookingId, attended: true })
    expect(await status(bookingId)).toBe('attended')
  })

  it('un cliente NO puede marcar asistencia (ni la suya)', async () => {
    const { bookingId, customerId } = await booked()
    expect(
      await code(markAttendance(deps(), { actor: actorFor(customerId), bookingId, attended: true })),
    ).toBe('FORBIDDEN')
    expect(await status(bookingId)).toBe('confirmed')
  })

  it('una reserva cancelada no se puede marcar', async () => {
    const { bookingId, customerId } = await booked()
    await cancelBooking(deps(fixedClock(BOOKED_AT)), {
      actor: actorFor(customerId),
      bookingId,
      policy: { freeCancelHoursBefore: 6 },
    })
    expect(await code(markAttendance(deps(), { actor: frontDeskActor, bookingId, attended: true }))).toBe(
      'BOOKING_INVALID_TRANSITION',
    )
    expect(await status(bookingId)).toBe('cancelled')
  })

  it('una clase cancelada por el estudio no deja marcar a nadie', async () => {
    const { bookingId, sessionId } = await booked()
    await cancelSession({ sql: db.sql, clock: fixedClock(BOOKED_AT) }, adminActor, {
      sessionId,
      reason: 'Lluvia',
    })
    expect(await code(markAttendance(deps(), { actor: frontDeskActor, bookingId, attended: true }))).toBe(
      'BOOKING_INVALID_TRANSITION',
    )
  })

  it('tras marcar asistencia ya no se puede cancelar (no hay reembolso a posteriori)', async () => {
    const { bookingId, customerId } = await booked()
    await markAttendance(deps(), { actor: frontDeskActor, bookingId, attended: true })
    expect(
      await code(
        cancelBooking(deps(), {
          actor: actorFor(customerId),
          bookingId,
          policy: { freeCancelHoursBefore: 6 },
        }),
      ),
    ).toBe('BOOKING_INVALID_TRANSITION')
    expect(await credits(customerId)).toBe(2)
  })

  it('ids inexistentes o mal formados: BOOKING_NOT_FOUND', async () => {
    for (const bookingId of ['no-es-uuid', '00000000-0000-4000-8000-000000000000']) {
      expect(await code(markAttendance(deps(), { actor: frontDeskActor, bookingId, attended: true }))).toBe(
        'BOOKING_NOT_FOUND',
      )
    }
  })

  it('la base impide marcar autoría en una reserva que no es attended/no_show', async () => {
    const { bookingId } = await booked()
    await expect(
      db.sql`update booking set attendance_marked_by = 'x', attendance_marked_at = now() where id = ${bookingId}`,
    ).rejects.toThrow(/booking_attendance_audit_ck/)
  })
})
