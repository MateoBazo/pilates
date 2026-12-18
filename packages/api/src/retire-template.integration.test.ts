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
import { createTemplate, getTemplates, materializeSessions, retireTemplate } from './scheduling'
import { actorFor, adminActor, coachActor, frontDeskActor } from './test-actors'

const TZ = 'America/La_Paz'
const NOW = new Date('2026-03-09T12:00:00Z') // lunes 08:00 en La Paz
let db: TestDatabase
let resources: string[]
const deps = () => ({ sql: db.sql, clock: fixedClock(NOW) })

beforeAll(async () => {
  db = await startTestDatabase()
  resources = await seedResources(db.sql, 3)
})
afterAll(async () => {
  await db?.stop()
})

/** Horario de los miércoles con 3 clases futuras (marzo 11, 18, 25). */
async function weeklyTemplate(classTypeId: string) {
  const { templateId } = await createTemplate(deps(), adminActor, {
    title: `Reformer ${classTypeId}`,
    classTypeId,
    weekday: 3,
    startTime: '07:00',
    durationMinutes: 50,
  })
  await materializeSessions(deps(), adminActor, {
    timezone: TZ,
    fromDate: '2026-03-09',
    toDate: '2026-03-27',
  })
  const sessions = await db.sql<
    { id: string }[]
  >`select id from class_session where template_id = ${templateId} order by starts_at`
  return { templateId, sessions: sessions.map((s) => s.id) }
}
async function book(sessionId: string, resourceIdx = 0) {
  const customerId = await seedCustomer(db.sql)
  await seedPurchase(db.sql, customerId, 2, new Date('2026-09-01T00:00:00Z'), NOW)
  await reserveSeat(deps(), {
    actor: actorFor(customerId),
    idempotencyKey: `r-${Math.random()}`,
    customerId,
    sessionId,
    resourceId: resources[resourceIdx] as string,
  })
  return customerId
}
const statusOf = async (id: string) =>
  (await db.sql`select status from class_session where id = ${id}`)[0]?.status
const credits = async (c: string) =>
  Number(
    (await db.sql`select coalesce(sum(credits),0)::text as s from credit_ledger where customer_id = ${c}`)[0]
      ?.s,
  )

describe('retireTemplate', () => {
  it('desactiva el horario y cancela las clases futuras SIN reservas', async () => {
    const { templateId, sessions } = await weeklyTemplate('r1')
    expect(sessions).toHaveLength(3)
    expect(await retireTemplate(deps(), adminActor, templateId)).toEqual({
      cancelledSessions: 3,
      keptWithBookings: 0,
    })
    for (const s of sessions) expect(await statusOf(s)).toBe('cancelled')
    expect((await getTemplates(deps(), adminActor)).find((t) => t.id === templateId)?.active).toBe(false)
  })

  it('NO toca las clases que ya tienen reservas ni a sus clientes; informa cuántas quedan', async () => {
    const { templateId, sessions } = await weeklyTemplate('r2')
    const customer = await book(sessions[1] as string)
    expect(await retireTemplate(deps(), adminActor, templateId)).toEqual({
      cancelledSessions: 2,
      keptWithBookings: 1,
    })
    expect(await statusOf(sessions[1] as string)).toBe('scheduled')
    expect(await statusOf(sessions[0] as string)).toBe('cancelled')
    expect(await credits(customer)).toBe(1) // su reserva sigue en pie y su crédito consumido
  })

  it('no toca clases pasadas, de otros horarios ni ya canceladas; y es repetible', async () => {
    const a = await weeklyTemplate('r3a')
    const b = await weeklyTemplate('r3b')
    await db.sql`update class_session set status='cancelled', cancelled_at=now(), cancel_reason='antes' where id = ${a.sessions[0] as string}`
    const past = crypto.randomUUID()
    await db.sql`insert into class_session (id, title, starts_at, ends_at, template_id)
                 values (${past}, 'pasada', '2026-03-04T11:00:00Z', '2026-03-04T11:50:00Z', ${a.templateId})`
    expect(await retireTemplate(deps(), adminActor, a.templateId)).toEqual({
      cancelledSessions: 2,
      keptWithBookings: 0,
    })
    expect(await statusOf(past)).toBe('scheduled')
    for (const s of b.sessions) expect(await statusOf(s)).toBe('scheduled')
    expect(await retireTemplate(deps(), adminActor, a.templateId)).toEqual({
      cancelledSessions: 0,
      keptWithBookings: 0,
    })
  })

  it('un horario retirado ya no genera clases nuevas', async () => {
    const { templateId } = await weeklyTemplate('r4')
    await retireTemplate(deps(), adminActor, templateId)
    const r = await materializeSessions(deps(), adminActor, {
      timezone: TZ,
      fromDate: '2026-03-30',
      toDate: '2026-04-30',
    })
    const [{ n }] =
      (await db.sql`select count(*)::int as n from class_session where template_id = ${templateId} and starts_at > '2026-03-28'`) as [
        { n: number },
      ]
    expect(n).toBe(0)
    expect(r.created).toBeGreaterThanOrEqual(0)
  })

  it.each([
    ['recepción', frontDeskActor],
    ['coach', coachActor],
    ['cliente', actorFor('x')],
  ])('%s NO puede retirar horarios', async (_n, actor) => {
    const { templateId, sessions } = await weeklyTemplate(`r5-${_n}`)
    await expect(retireTemplate(deps(), actor, templateId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await statusOf(sessions[0] as string)).toBe('scheduled')
    expect((await getTemplates(deps(), adminActor)).find((t) => t.id === templateId)?.active).toBe(true)
  })

  it('horario inexistente', async () => {
    await expect(
      retireTemplate(deps(), adminActor, '00000000-0000-4000-8000-000000000000'),
    ).rejects.toMatchObject({
      code: 'SCHEDULE_INVALID',
    })
  })

  it('dos personas retirando el mismo horario a la vez: ninguna falla y cada clase se cancela una sola vez', async () => {
    for (let i = 0; i < 5; i++) {
      const { templateId, sessions } = await weeklyTemplate(`r6-${i}`)
      const rs = await Promise.all([
        retireTemplate(deps(), adminActor, templateId),
        retireTemplate(deps(), adminActor, templateId),
        retireTemplate(deps(), adminActor, templateId),
      ])
      expect(rs.reduce((t, r) => t + r.cancelledSessions, 0)).toBe(sessions.length)
      for (const id of sessions) expect(await statusOf(id)).toBe('cancelled')
    }
  })

  it('si otra persona cancela una clase justo mientras se retira el horario, no falla (determinista)', async () => {
    const { templateId, sessions } = await weeklyTemplate('r7')
    const target = sessions[1] as string
    let release!: () => void
    const held = new Promise<void>((r) => {
      release = r
    })
    let locked!: () => void
    const isLocked = new Promise<void>((r) => {
      locked = r
    })
    const holder = db.sql.begin(async (tx) => {
      await tx`select id from class_session where id = ${target} for update`
      locked()
      await held
      await tx`update class_session set status = 'cancelled', cancelled_at = now(), cancel_reason = 'otra persona' where id = ${target}`
    })
    await isLocked
    const pending = retireTemplate(deps(), adminActor, templateId) // se bloquea al llegar a `target`
    await new Promise((r) => setTimeout(r, 500))
    release()
    await holder
    const r = await pending
    expect(r).toEqual({ cancelledSessions: 2, keptWithBookings: 0 })
    for (const id of sessions) expect(await statusOf(id)).toBe('cancelled')
  })
})
