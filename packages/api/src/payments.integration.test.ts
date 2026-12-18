import { loadLedger } from '@pilates/db'
import {
  seedCustomer,
  seedResources,
  seedSession,
  startTestDatabase,
  type TestDatabase,
} from '@pilates/db/testing'
import { balance, DomainError, fixedClock } from '@pilates/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cancelBooking, reserveSeat } from './booking'
import {
  findCustomerByEmail,
  listPayments,
  type RecordPaymentInput,
  recordManualPayment,
  voidPayment,
} from './payments'
import { actorFor, adminActor, coachActor, frontDeskActor } from './test-actors'

let db: TestDatabase
let resources: string[]
const NOW = new Date('2026-03-09T12:00:00Z')
const deps = () => ({ sql: db.sql, clock: fixedClock(NOW) })
const PACK = { id: 'pack-8', name: 'Pack 8 clases', credits: 8, priceCents: 48000, validityDays: 60 }
let n = 0
const key = () => `pago-${Date.now()}-${++n}-abcdef`

beforeAll(async () => {
  db = await startTestDatabase()
  resources = await seedResources(db.sql, 3)
})
afterAll(async () => {
  await db?.stop()
})

const pay = (customerId: string, over: Partial<RecordPaymentInput> = {}) =>
  recordManualPayment(deps(), {
    actor: frontDeskActor,
    idempotencyKey: key(),
    customerId,
    package: PACK,
    method: 'cash',
    ...over,
  })
const credits = async (customerId: string) =>
  balance(await db.sql.begin((tx) => loadLedger(tx, customerId)), NOW)
const code = async (p: Promise<unknown>) => {
  try {
    await p
    return 'OK'
  } catch (e) {
    return e instanceof DomainError ? e.code : `OTRO: ${String(e)}`
  }
}

describe('recordManualPayment', () => {
  it('acredita el paquete: saldo, vencimiento y registro del pago con quién cobró', async () => {
    const c = await seedCustomer(db.sql)
    const r = await pay(c, { method: 'transfer', reference: '  TRX-123  ' })
    expect(r.replayed).toBe(false)
    expect(await credits(c)).toBe(8)
    const [lot] =
      await db.sql`select credits, expires_at, actor, kind from credit_ledger where customer_id = ${c}`
    expect(lot).toMatchObject({ credits: 8, kind: 'purchase', actor: frontDeskActor.userId })
    expect(new Date(lot?.expires_at).getTime()).toBe(NOW.getTime() + 60 * 86_400_000)
    const [p] = await listPayments(deps(), frontDeskActor, c)
    expect(p).toMatchObject({
      packageName: 'Pack 8 clases',
      credits: 8,
      amountCents: 48000,
      method: 'transfer',
      reference: 'TRX-123',
      receivedBy: frontDeskActor.userId,
      voided: false,
    })
  })

  it('es idempotente: repetir la clave (doble clic) no duplica créditos ni pagos', async () => {
    const c = await seedCustomer(db.sql)
    const k = key()
    const a = await pay(c, { idempotencyKey: k })
    const b = await pay(c, { idempotencyKey: k })
    expect(b).toEqual({ paymentId: a.paymentId, replayed: true })
    expect(await credits(c)).toBe(8)
    expect(await listPayments(deps(), frontDeskActor, c)).toHaveLength(1)
  })

  it('la misma clave para OTRO cliente, paquete o método se rechaza (no es un reintento)', async () => {
    const c1 = await seedCustomer(db.sql)
    const c2 = await seedCustomer(db.sql)
    const k = key()
    await pay(c1, { idempotencyKey: k })
    expect(await code(pay(c2, { idempotencyKey: k }))).toBe('IDEMPOTENCY_KEY_REUSED')
    expect(await code(pay(c1, { idempotencyKey: k, method: 'qr' }))).toBe('IDEMPOTENCY_KEY_REUSED')
    expect(await code(pay(c1, { idempotencyKey: k, package: { ...PACK, id: 'otro' } }))).toBe(
      'IDEMPOTENCY_KEY_REUSED',
    )
    expect(await credits(c2)).toBe(0)
  })

  it('dos cobros distintos suman créditos en lotes separados', async () => {
    const c = await seedCustomer(db.sql)
    await pay(c)
    await pay(c, { package: { ...PACK, id: 'clase-suelta', credits: 1, validityDays: 14 } })
    expect(await credits(c)).toBe(9)
  })

  it.each([
    ['cliente', actorFor('x')],
    ['coach', coachActor],
  ])('%s NO puede cobrar', async (_n, actor) => {
    const c = await seedCustomer(db.sql)
    expect(await code(pay(c, { actor }))).toBe('FORBIDDEN')
    expect(await credits(c)).toBe(0)
    expect(await db.sql`select 1 from payment where customer_id = ${c}`).toHaveLength(0)
  })

  it('cliente inexistente', async () => {
    expect(await code(pay('00000000-0000-4000-8000-000000000000'))).toBe('CUSTOMER_NOT_FOUND')
  })

  it.each([
    ['0 créditos', { package: { ...PACK, credits: 0 } }],
    ['créditos negativos', { package: { ...PACK, credits: -5 } }],
    ['créditos decimales', { package: { ...PACK, credits: 1.5 } }],
    ['precio negativo', { package: { ...PACK, priceCents: -1 } }],
    ['precio decimal', { package: { ...PACK, priceCents: 10.5 } }],
    ['vigencia 0', { package: { ...PACK, validityDays: 0 } }],
    ['créditos absurdos', { package: { ...PACK, credits: 1_000_000 } }],
    ['método inválido', { method: 'bitcoin' as never }],
    ['clave corta', { idempotencyKey: 'abc' }],
    ['referencia enorme', { reference: 'x'.repeat(121) }],
  ])('rechaza %s sin escribir nada', async (_n, over) => {
    const c = await seedCustomer(db.sql)
    expect(await code(pay(c, over as Partial<RecordPaymentInput>))).toBe('PAYMENT_INVALID')
    expect(await credits(c)).toBe(0)
    expect(await db.sql`select 1 from payment where customer_id = ${c}`).toHaveLength(0)
  })

  it('un precio 0 (cortesía) es válido y queda registrado', async () => {
    const c = await seedCustomer(db.sql)
    await pay(c, { package: { ...PACK, priceCents: 0 } })
    expect((await listPayments(deps(), frontDeskActor, c))[0]?.amountCents).toBe(0)
  })

  it('los créditos pagados se pueden usar para reservar', async () => {
    const c = await seedCustomer(db.sql)
    await pay(c)
    const session = await seedSession(db.sql, new Date('2026-03-10T11:00:00Z'))
    await reserveSeat(deps(), {
      actor: actorFor(c),
      idempotencyKey: key(),
      customerId: c,
      sessionId: session,
      resourceId: resources[0] as string,
    })
    expect(await credits(c)).toBe(7)
  })
})

describe('voidPayment', () => {
  it('anula un pago sin uso: quita los créditos, deja el pago marcado y la historia intacta', async () => {
    const c = await seedCustomer(db.sql)
    const { paymentId } = await pay(c)
    await voidPayment(deps(), { actor: adminActor, paymentId, reason: 'Monto mal cargado' })
    expect(await credits(c)).toBe(0)
    const [p] = await listPayments(deps(), frontDeskActor, c)
    expect(p?.voided).toBe(true)
    const ledger =
      await db.sql`select kind, credits, reason, actor from credit_ledger where customer_id = ${c} order by occurred_at, id`
    expect(ledger.map((l) => l.kind).sort()).toEqual(['adjustment', 'purchase'])
    const [v] = await db.sql`select voided_by, void_reason from payment where id = ${paymentId}`
    expect(v).toMatchObject({ voided_by: adminActor.userId, void_reason: 'Monto mal cargado' })
  })

  it('anular dos veces falla y no resta de nuevo', async () => {
    const c = await seedCustomer(db.sql)
    await pay(c, { package: { ...PACK, credits: 4 } })
    const { paymentId } = await pay(c, { package: { ...PACK, credits: 3 } })
    await voidPayment(deps(), { actor: adminActor, paymentId, reason: 'Error' })
    expect(await code(voidPayment(deps(), { actor: adminActor, paymentId, reason: 'Error' }))).toBe(
      'PAYMENT_ALREADY_VOIDED',
    )
    expect(await credits(c)).toBe(4)
  })

  it('no se puede anular si ya se usó un crédito', async () => {
    const c = await seedCustomer(db.sql)
    const { paymentId } = await pay(c)
    const session = await seedSession(db.sql, new Date('2026-03-10T11:00:00Z'))
    await reserveSeat(deps(), {
      actor: actorFor(c),
      idempotencyKey: key(),
      customerId: c,
      sessionId: session,
      resourceId: resources[1] as string,
    })
    expect(await code(voidPayment(deps(), { actor: adminActor, paymentId, reason: 'Error' }))).toBe(
      'PAYMENT_CREDITS_USED',
    )
    expect(await credits(c)).toBe(7)
    expect((await listPayments(deps(), frontDeskActor, c))[0]?.voided).toBe(false)
  })

  it('tampoco si usó y luego canceló (hay movimientos en el lote)', async () => {
    const c = await seedCustomer(db.sql)
    const { paymentId } = await pay(c)
    const session = await seedSession(db.sql, new Date('2026-03-10T11:00:00Z'))
    await reserveSeat(deps(), {
      actor: actorFor(c),
      idempotencyKey: key(),
      customerId: c,
      sessionId: session,
      resourceId: resources[2] as string,
    })
    const [b] = await db.sql`select id from booking where customer_id = ${c}`
    await cancelBooking(deps(), {
      actor: actorFor(c),
      bookingId: b?.id as string,
      policy: { freeCancelHoursBefore: 6 },
    })
    expect(await credits(c)).toBe(8)
    expect(await code(voidPayment(deps(), { actor: adminActor, paymentId, reason: 'Error' }))).toBe(
      'PAYMENT_CREDITS_USED',
    )
  })

  it.each([
    ['recepción', frontDeskActor],
    ['coach', coachActor],
    ['cliente', actorFor('x')],
  ])('%s NO puede anular', async (_n, actor) => {
    const c = await seedCustomer(db.sql)
    const { paymentId } = await pay(c)
    expect(await code(voidPayment(deps(), { actor, paymentId, reason: 'Error' }))).toBe('FORBIDDEN')
    expect(await credits(c)).toBe(8)
  })

  it('exige motivo y un id válido', async () => {
    const c = await seedCustomer(db.sql)
    const { paymentId } = await pay(c)
    expect(await code(voidPayment(deps(), { actor: adminActor, paymentId, reason: '  ' }))).toBe(
      'PAYMENT_INVALID',
    )
    expect(
      await code(voidPayment(deps(), { actor: adminActor, paymentId: 'no-uuid', reason: 'Error' })),
    ).toBe('PAYMENT_NOT_FOUND')
    expect(
      await code(
        voidPayment(deps(), {
          actor: adminActor,
          paymentId: '00000000-0000-4000-8000-000000000000',
          reason: 'Error',
        }),
      ),
    ).toBe('PAYMENT_NOT_FOUND')
    expect(await credits(c)).toBe(8)
  })
})

describe('integridad en la base', () => {
  it('un pago no se puede borrar ni editar (salvo anular), ni siquiera por SQL directo', async () => {
    const c = await seedCustomer(db.sql)
    const { paymentId } = await pay(c)
    await expect(db.sql`delete from payment where id = ${paymentId}`).rejects.toThrow(/no se puede borrar/)
    await expect(db.sql`update payment set amount_cents = 1 where id = ${paymentId}`).rejects.toThrow(
      /inmutable/,
    )
    await expect(db.sql`update payment set voided_at = now() where id = ${paymentId}`).rejects.toThrow(
      /check/i,
    )
  })
})

describe('findCustomerByEmail / listPayments', () => {
  it('encuentra por correo (sin importar mayúsculas) con su saldo; null si no existe', async () => {
    const c = await seedCustomer(db.sql)
    await db.sql`update customer set email = 'Ana.Perez@Ejemplo.com' where id = ${c}`
    await pay(c)
    const r = await findCustomerByEmail(deps(), frontDeskActor, '  ana.perez@ejemplo.COM ')
    expect(r).toMatchObject({ customerId: c, credits: 8 })
    expect(await findCustomerByEmail(deps(), frontDeskActor, 'nadie@ejemplo.com')).toBeNull()
    expect(await findCustomerByEmail(deps(), frontDeskActor, '')).toBeNull()
  })

  it('un cliente o un coach no pueden buscar clientes ni ver pagos', async () => {
    const c = await seedCustomer(db.sql)
    expect(await code(findCustomerByEmail(deps(), actorFor(c), 'a@b.com'))).toBe('FORBIDDEN')
    expect(await code(listPayments(deps(), actorFor(c), c))).toBe('FORBIDDEN')
    expect(await code(findCustomerByEmail(deps(), coachActor, 'a@b.com'))).toBe('FORBIDDEN')
  })
})
