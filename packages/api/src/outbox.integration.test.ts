import { enqueueOutbox } from '@pilates/db'
import {
  seedCustomer,
  seedPurchase,
  seedResources,
  seedSession,
  startTestDatabase,
  type TestDatabase,
} from '@pilates/db/testing'
import type { Actor } from '@pilates/domain'
import { DomainError, fixedClock } from '@pilates/domain'
import { memoryNotifier, type Notifier } from '@pilates/notifications'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cancelBooking, reserveSeat } from './booking'
import { getOutboxHealth, processOutbox, retryDelayMs } from './outbox'
import { recordManualPayment } from './payments'
import { cancelSession } from './scheduling'
import { actorFor, adminActor, frontDeskActor } from './test-actors'

let db: TestDatabase
let resources: string[]
const NOW = new Date('2026-03-09T12:00:00Z')
const CLASS_AT = new Date('2026-03-10T11:00:00Z') // 07:00 en La Paz
const deps = (now = NOW) => ({ sql: db.sql, clock: fixedClock(now) })
let n = 0
const key = () => `ob-${++n}-xxxxxxxx`
let seat = 0

beforeAll(async () => {
  db = await startTestDatabase()
  resources = await seedResources(db.sql, 10)
})
afterAll(async () => {
  await db?.stop()
})

async function customer(
  email: string | null = `c${Math.random().toString(36).slice(2)}@ejemplo.com`,
  credits = 3,
) {
  const id = await seedCustomer(db.sql, 'Valeria Quispe')
  await db.sql`update customer set email = ${email} where id = ${id}`
  if (credits > 0) await seedPurchase(db.sql, id, credits, new Date('2026-09-01T00:00:00Z'), NOW)
  return id
}
const events = (customerId: string) =>
  db.sql<
    {
      id: string
      kind: string
      status: string
      payload: Record<string, unknown>
      attempts: number
      next_attempt_at: Date
      last_error: string | null
      dedupe_key: string
    }[]
  >`
    select id, kind, status, payload, attempts, next_attempt_at, last_error, dedupe_key from outbox_event where customer_id = ${customerId} order by created_at, id`
const reserve = async (customerId: string, sessionId: string, at = NOW) =>
  reserveSeat(deps(at), {
    actor: actorFor(customerId),
    idempotencyKey: key(),
    customerId,
    sessionId,
    resourceId: resources[seat++ % 10] as string,
  })
const worker = (
  notifier: Pick<Notifier, 'sendEmail'>,
  now = NOW,
  onError?: (e: unknown, id: string) => void,
) => ({
  ...deps(now),
  notifier,
  studioName: 'PilatesBO',
  timezone: 'America/La_Paz',
  ...(onError ? { onError } : {}),
})
const failing = (): Pick<Notifier, 'sendEmail'> => ({
  async sendEmail() {
    throw new Error('SMTP caído para valeria@ejemplo.com')
  },
})

describe('los hechos guardan su aviso en la misma transacción', () => {
  it('reservar crea UN aviso booking_confirmed con los datos de la clase', async () => {
    const c = await customer()
    const sessionId = await seedSession(db.sql, CLASS_AT, 'Reformer Mañana')
    const r = await reserve(c, sessionId)
    const [e, ...rest] = await events(c)
    expect(rest).toHaveLength(0)
    expect(e).toMatchObject({
      kind: 'booking_confirmed',
      status: 'pending',
      dedupe_key: `booking_confirmed:${r.bookingId}`,
    })
    expect(e?.payload).toMatchObject({ title: 'Reformer Mañana', startsAt: CLASS_AT.toISOString() })
    expect(typeof e?.payload.resourceLabel).toBe('string')
  })

  it('repetir la reserva (misma clave) no crea un segundo aviso', async () => {
    const c = await customer()
    const sessionId = await seedSession(db.sql, CLASS_AT)
    const k = key()
    const input = {
      actor: actorFor(c),
      idempotencyKey: k,
      customerId: c,
      sessionId,
      resourceId: resources[0] as string,
    }
    await reserveSeat(deps(), input)
    await reserveSeat(deps(), input)
    expect(await events(c)).toHaveLength(1)
  })

  it('si la reserva FALLA (sin créditos, camilla tomada) no queda ningún aviso', async () => {
    const poor = await customer('poor@ejemplo.com', 0)
    const sessionId = await seedSession(db.sql, CLASS_AT)
    await expect(reserve(poor, sessionId)).rejects.toBeInstanceOf(DomainError)
    expect(await events(poor)).toHaveLength(0)

    const first = await customer()
    const second = await customer()
    await reserveSeat(deps(), {
      actor: actorFor(first),
      idempotencyKey: key(),
      customerId: first,
      sessionId,
      resourceId: resources[9] as string,
    })
    await expect(
      reserveSeat(deps(), {
        actor: actorFor(second),
        idempotencyKey: key(),
        customerId: second,
        sessionId,
        resourceId: resources[9] as string,
      }),
    ).rejects.toBeInstanceOf(DomainError)
    expect(await events(second)).toHaveLength(0)
  })

  it('cancelar con tiempo avisa «refund»; cancelar tarde avisa «forfeit»', async () => {
    const c = await customer()
    const early = await seedSession(db.sql, new Date(NOW.getTime() + 48 * 3_600_000))
    const late = await seedSession(db.sql, new Date(NOW.getTime() + 2 * 3_600_000))
    const b1 = await reserve(c, early)
    const b2 = await reserve(c, late)
    const policy = { freeCancelHoursBefore: 6 }
    await cancelBooking(deps(), { actor: actorFor(c), bookingId: b1.bookingId, policy })
    await cancelBooking(deps(), { actor: actorFor(c), bookingId: b2.bookingId, policy })
    const cancelled = (await events(c)).filter((e) => e.kind === 'booking_cancelled')
    expect(cancelled.map((e) => e.payload.outcome).sort()).toEqual(['forfeit', 'refund'])
  })

  it('la clase cancelada por el estudio avisa a CADA cliente con lo que se le devolvió', async () => {
    const a = await customer()
    const b = await customer()
    const sessionId = await seedSession(db.sql, new Date(NOW.getTime() + 2 * 3_600_000), 'Clase X')
    await reserve(a, sessionId)
    await reserve(b, sessionId)
    await cancelSession(deps(), adminActor, { sessionId, reason: 'Lluvia fuerte' })
    for (const c of [a, b]) {
      const e = (await events(c)).find((x) => x.kind === 'class_cancelled')
      expect(e?.payload).toMatchObject({ title: 'Clase X', reason: 'Lluvia fuerte', creditsRefunded: 1 })
    }
  })

  it('el cobro de un paquete avisa una sola vez, también al repetir la clave', async () => {
    const c = await customer(undefined, 0)
    const input = {
      actor: frontDeskActor,
      idempotencyKey: key(),
      customerId: c,
      package: { id: 'pack-4', name: 'Pack 4 clases', credits: 4, priceCents: 28000, validityDays: 30 },
      method: 'qr' as const,
    }
    await recordManualPayment(deps(), input)
    await recordManualPayment(deps(), input)
    const evs = await events(c)
    expect(evs).toHaveLength(1)
    expect(evs[0]).toMatchObject({ kind: 'payment_recorded' })
    expect(evs[0]?.payload).toMatchObject({
      packageName: 'Pack 4 clases',
      credits: 4,
      amountCents: 28000,
      method: 'qr',
    })
  })
})

describe('enqueueOutbox', () => {
  it('el mismo hecho (misma dedupeKey) no genera dos avisos ni falla', async () => {
    const c = await customer()
    const e = {
      id: crypto.randomUUID(),
      kind: 'payment_recorded' as const,
      customerId: c,
      payload: {},
      dedupeKey: `dup-${Math.random()}`,
      now: NOW,
    }
    await db.sql.begin(async (tx) => {
      await enqueueOutbox(tx, e)
      await enqueueOutbox(tx, { ...e, id: crypto.randomUUID() })
    })
    expect(await events(c)).toHaveLength(1)
  })
})

describe('processOutbox', () => {
  it('envía el correo al cliente, con su hora local, y marca el aviso como enviado', async () => {
    const c = await customer('valeria@ejemplo.com')
    await reserve(c, await seedSession(db.sql, CLASS_AT, 'Reformer'))
    const mail = memoryNotifier()
    expect(await processOutbox(worker(mail), {})).toMatchObject({ sent: expect.any(Number) })
    const sent = mail.emails.filter((m) => m.to === 'valeria@ejemplo.com')
    expect(sent).toHaveLength(1)
    expect(sent[0]?.email.subject).toContain('Reserva confirmada: Reformer')
    expect(sent[0]?.email.text).toContain('07:00')
    const [e] = await events(c)
    expect(e).toMatchObject({ status: 'sent', attempts: 1, last_error: null })
  })

  it('un aviso ya enviado no se vuelve a enviar', async () => {
    const c = await customer('unavez@ejemplo.com')
    await reserve(c, await seedSession(db.sql, CLASS_AT))
    const mail = memoryNotifier()
    await processOutbox(worker(mail))
    await processOutbox(worker(mail))
    expect(mail.emails.filter((m) => m.to === 'unavez@ejemplo.com')).toHaveLength(1)
  })

  it('un cliente SIN correo se omite (skipped) sin fallar', async () => {
    const c = await customer(null)
    await reserve(c, await seedSession(db.sql, CLASS_AT))
    const mail = memoryNotifier()
    await processOutbox(worker(mail))
    expect((await events(c))[0]).toMatchObject({ status: 'skipped', last_error: 'NO_EMAIL' })
    expect(mail.emails).toHaveLength(0)
  })

  it('si el correo falla: la reserva sigue en pie, el aviso se reprograma con espera y NO guarda la dirección en el error', async () => {
    const c = await customer('valeria@ejemplo.com')
    const sessionId = await seedSession(db.sql, CLASS_AT)
    const { bookingId } = await reserve(c, sessionId)
    const seen: unknown[] = []
    await processOutbox(worker(failing(), NOW, (e) => seen.push(e)))
    const [e] = await events(c)
    expect(e).toMatchObject({ status: 'pending', attempts: 1, last_error: 'SEND_FAILED' })
    expect(e?.next_attempt_at.getTime()).toBe(NOW.getTime() + retryDelayMs(1))
    expect(JSON.stringify(e)).not.toContain('valeria@ejemplo.com')
    expect(seen).toHaveLength(1) // el operador sí ve el detalle en su log
    const [b] = await db.sql`select status from booking where id = ${bookingId}`
    expect(b?.status).toBe('confirmed')
  })

  it('no reintenta antes de tiempo; al llegar la hora lo envía y queda sent', async () => {
    const c = await customer('retry@ejemplo.com')
    await reserve(c, await seedSession(db.sql, CLASS_AT))
    await processOutbox(worker(failing()))
    const mail = memoryNotifier()
    const tooEarly = new Date(NOW.getTime() + retryDelayMs(1) - 1000)
    await processOutbox(worker(mail, tooEarly))
    expect(mail.emails.filter((m) => m.to === 'retry@ejemplo.com')).toHaveLength(0)
    const onTime = new Date(NOW.getTime() + retryDelayMs(1))
    await processOutbox(worker(mail, onTime))
    expect(mail.emails.filter((m) => m.to === 'retry@ejemplo.com')).toHaveLength(1)
    expect((await events(c))[0]).toMatchObject({ status: 'sent', attempts: 2 })
  })

  it('tras agotar los intentos queda failed (para el operador) y deja de reintentarse', async () => {
    const c = await customer('agotado@ejemplo.com')
    await reserve(c, await seedSession(db.sql, CLASS_AT))
    let t = NOW
    for (let i = 0; i < 3; i++) {
      await processOutbox(worker(failing(), t), { maxAttempts: 3 })
      t = new Date(t.getTime() + 24 * 3_600_000)
    }
    expect((await events(c))[0]).toMatchObject({ status: 'failed', attempts: 3, last_error: 'SEND_FAILED' })
    const mail = memoryNotifier()
    await processOutbox(worker(mail, new Date(t.getTime() + 24 * 3_600_000 * 30)))
    expect(mail.emails.filter((m) => m.to === 'agotado@ejemplo.com')).toHaveLength(0)
  })

  it('un payload corrupto falla de inmediato (INVALID_PAYLOAD) sin reintentos y sin frenar a los demás', async () => {
    const bad = await customer('bad@ejemplo.com')
    const good = await customer('good@ejemplo.com')
    await db.sql`insert into outbox_event (id, kind, customer_id, payload, dedupe_key, next_attempt_at, created_at)
                 values (${crypto.randomUUID()}, 'booking_confirmed', ${bad}, '{"title": 5}'::jsonb, ${`bad-${Math.random()}`}, ${NOW}, ${NOW})`
    await reserve(good, await seedSession(db.sql, CLASS_AT))
    const mail = memoryNotifier()
    await processOutbox(worker(mail))
    expect((await events(bad))[0]).toMatchObject({
      status: 'failed',
      last_error: 'INVALID_PAYLOAD',
      attempts: 1,
    })
    expect(mail.emails.some((m) => m.to === 'good@ejemplo.com')).toBe(true)
  })

  it('un aviso reservado por un worker vivo no lo toma otro; si ese worker muere, al vencer la reserva sí', async () => {
    const c = await customer('crash@ejemplo.com')
    await reserve(c, await seedSession(db.sql, CLASS_AT))
    // Un worker «toma» el aviso y muere sin terminarlo
    await db.sql`update outbox_event set locked_until = ${new Date(NOW.getTime() + 120_000)} where customer_id = ${c}`
    const mail = memoryNotifier()
    await processOutbox(worker(mail, new Date(NOW.getTime() + 60_000)))
    expect(mail.emails.filter((m) => m.to === 'crash@ejemplo.com')).toHaveLength(0)
    await processOutbox(worker(mail, new Date(NOW.getTime() + 121_000)))
    expect(mail.emails.filter((m) => m.to === 'crash@ejemplo.com')).toHaveLength(1)
  })

  it('respeta el tamaño del lote', async () => {
    const c = await customer('lote@ejemplo.com', 10)
    for (let i = 0; i < 4; i++)
      await reserve(c, await seedSession(db.sql, new Date(CLASS_AT.getTime() + i * 86_400_000)))
    const mail = memoryNotifier()
    await processOutbox(worker(mail), { batchSize: 2 })
    expect(mail.emails.filter((m) => m.to === 'lote@ejemplo.com')).toHaveLength(2)
  })

  it('retryDelayMs crece 1 → 5 → 30 → 120 → 360 min y se queda en 360', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map((a) => retryDelayMs(a) / 60_000)).toEqual([
      1, 5, 30, 120, 360, 360, 360,
    ])
  })
})

describe('getOutboxHealth', () => {
  const owner: Actor = { userId: 'owner-1', role: 'owner' }

  it('cuenta pendientes y fallidos; solo el owner lo ve', async () => {
    const before = await getOutboxHealth(deps(), owner)
    const c = await customer('salud@ejemplo.com')
    await reserve(c, await seedSession(db.sql, CLASS_AT))
    expect((await getOutboxHealth(deps(), owner)).pending).toBe(before.pending + 1)
    await db.sql`update outbox_event set status = 'failed' where customer_id = ${c}`
    const after = await getOutboxHealth(deps(), owner)
    expect(after.failed).toBe(before.failed + 1)
    expect(after.pending).toBe(before.pending)
    for (const actor of [adminActor, frontDeskActor, actorFor(c)]) {
      await expect(getOutboxHealth(deps(), actor)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
  })
})
