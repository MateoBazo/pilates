import { loadLedger } from '@pilates/db'
import { seedCustomer, seedPurchase, startTestDatabase, type TestDatabase } from '@pilates/db/testing'
import { balance, DomainError, fixedClock } from '@pilates/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adjustCredits, getCreditStatement, getCustomerName, searchCustomers } from './customers'
import { actorFor, adminActor, coachActor, frontDeskActor } from './test-actors'

let db: TestDatabase
const NOW = new Date('2026-03-09T12:00:00Z')
const deps = () => ({ sql: db.sql, clock: fixedClock(NOW) })
let n = 0
const key = () => `ajuste-${Date.now()}-${++n}-xxxx`

beforeAll(async () => {
  db = await startTestDatabase()
})
afterAll(async () => {
  await db?.stop()
})

const credits = async (c: string) => balance(await db.sql.begin((tx) => loadLedger(tx, c)), NOW)
const code = async (p: Promise<unknown>) => {
  try {
    await p
    return 'OK'
  } catch (e) {
    return e instanceof DomainError ? e.code : `OTRO: ${String(e)}`
  }
}
const adjust = (customerId: string, delta: number, over: Record<string, unknown> = {}) =>
  adjustCredits(deps(), {
    actor: adminActor,
    customerId,
    delta,
    reason: 'Compensación por clase cancelada',
    idempotencyKey: key(),
    ...over,
  })
const EXP = (days: number) => new Date(NOW.getTime() + days * 86_400_000)

describe('adjustCredits', () => {
  it('positivo: crea un lote nuevo con vigencia (30 días por defecto) y deja motivo y autor', async () => {
    const c = await seedCustomer(db.sql)
    await adjust(c, 3)
    expect(await credits(c)).toBe(3)
    const [e] =
      await db.sql`select kind, credits, reason, actor, expires_at from credit_ledger where customer_id = ${c}`
    expect(e).toMatchObject({
      kind: 'adjustment',
      credits: 3,
      actor: adminActor.userId,
      reason: 'Compensación por clase cancelada',
    })
    expect(new Date(e?.expires_at).getTime()).toBe(EXP(30).getTime())
    await adjust(c, 1, { validityDays: 7 })
    const st = await getCreditStatement(deps(), frontDeskActor, c)
    expect(st.lots.map((l) => l.expiresAt.getTime()).sort()).toEqual([EXP(7).getTime(), EXP(30).getTime()])
  })

  it('negativo: descuenta FIFO (primero el lote que vence antes) y no toca los demás', async () => {
    const c = await seedCustomer(db.sql)
    const soon = await seedPurchase(db.sql, c, 2, EXP(10), NOW)
    const later = await seedPurchase(db.sql, c, 5, EXP(60), NOW)
    await adjust(c, -3)
    expect(await credits(c)).toBe(4)
    const rows =
      await db.sql`select lot_id, credits from credit_ledger where customer_id = ${c} and kind = 'adjustment' order by credits`
    expect(
      rows.map((r) => [r.lot_id === soon ? 'soon' : r.lot_id === later ? 'later' : '?', r.credits]),
    ).toEqual([
      ['soon', -2],
      ['later', -1],
    ])
  })

  it('negativo mayor al saldo: CREDITS_INSUFFICIENT y no escribe nada (ni la clave)', async () => {
    const c = await seedCustomer(db.sql)
    await seedPurchase(db.sql, c, 2, EXP(30), NOW)
    const k = key()
    expect(await code(adjust(c, -3, { idempotencyKey: k }))).toBe('CREDITS_INSUFFICIENT')
    expect(await credits(c)).toBe(2)
    // la clave quedó libre: el mismo intento, corregido, sí se aplica
    await adjust(c, -2, { idempotencyKey: k })
    expect(await credits(c)).toBe(0)
  })

  it('no descuenta de lotes vencidos', async () => {
    const c = await seedCustomer(db.sql)
    await seedPurchase(
      db.sql,
      c,
      5,
      new Date(NOW.getTime() - 86_400_000),
      new Date(NOW.getTime() - 40 * 86_400_000),
    )
    expect(await code(adjust(c, -1))).toBe('CREDITS_INSUFFICIENT')
  })

  it('es idempotente: la misma clave no aplica dos veces; con otro cliente se rechaza', async () => {
    const c = await seedCustomer(db.sql)
    const other = await seedCustomer(db.sql)
    const k = key()
    expect((await adjust(c, 2, { idempotencyKey: k })).replayed).toBe(false)
    expect((await adjust(c, 2, { idempotencyKey: k })).replayed).toBe(true)
    expect(await credits(c)).toBe(2)
    expect(await code(adjust(other, 2, { idempotencyKey: k }))).toBe('IDEMPOTENCY_KEY_REUSED')
    expect(await credits(other)).toBe(0)
  })

  it.each([
    ['recepción', frontDeskActor],
    ['coach', coachActor],
    ['cliente', actorFor('x')],
  ])('%s NO puede ajustar créditos', async (_n, actor) => {
    const c = await seedCustomer(db.sql)
    expect(await code(adjust(c, 5, { actor }))).toBe('FORBIDDEN')
    expect(await credits(c)).toBe(0)
  })

  it.each([
    ['cero', { delta: 0 }],
    ['decimal', { delta: 1.5 }],
    ['absurdo', { delta: 100000 }],
    ['sin motivo', { reason: '  ' }],
    ['motivo enorme', { reason: 'x'.repeat(201) }],
    ['clave corta', { idempotencyKey: 'abc' }],
    ['vigencia 0', { validityDays: 0 }],
    ['vigencia decimal', { validityDays: 2.5 }],
  ])('rechaza %s', async (_n, over) => {
    const c = await seedCustomer(db.sql)
    const { delta = 1, ...rest } = over as { delta?: number }
    expect(await code(adjust(c, delta, rest))).toBe('LEDGER_INVALID_ENTRY')
    expect(await credits(c)).toBe(0)
  })

  it('cliente inexistente o id inválido', async () => {
    expect(await code(adjust('00000000-0000-4000-8000-000000000000', 1))).toBe('CUSTOMER_NOT_FOUND')
    expect(await code(adjust('no-uuid', 1))).toBe('CUSTOMER_NOT_FOUND')
  })
})

describe('searchCustomers', () => {
  async function named(name: string, email: string | null, phone = '70000000') {
    const id = await seedCustomer(db.sql, name)
    await db.sql`update customer set email = ${email}, phone = ${phone} where id = ${id}`
    return id
  }

  it('busca por nombre, correo o celular sin importar mayúsculas ni tildes de caja', async () => {
    const a = await named('Valeria Quispe Zeta', 'vale.zeta@ejemplo.com', '71112222')
    await named('Otra Persona', 'otra@ejemplo.com', '79998888')
    expect((await searchCustomers(deps(), frontDeskActor, 'QUISPE ZETA')).map((r) => r.customerId)).toEqual([
      a,
    ])
    expect((await searchCustomers(deps(), frontDeskActor, 'vale.zeta@')).map((r) => r.customerId)).toEqual([
      a,
    ])
    expect((await searchCustomers(deps(), frontDeskActor, '71112222')).map((r) => r.customerId)).toEqual([a])
    expect(await searchCustomers(deps(), frontDeskActor, 'nadie-con-este-texto')).toEqual([])
  })

  it('los comodines que escribe la persona son literales (no devuelve a todos)', async () => {
    await named('Persona Uno', 'uno@ejemplo.com')
    await named('Persona Dos', 'dos@ejemplo.com')
    expect(await searchCustomers(deps(), frontDeskActor, '%')).toEqual([])
    expect(await searchCustomers(deps(), frontDeskActor, '_')).toEqual([])
    expect(await searchCustomers(deps(), frontDeskActor, '\\')).toEqual([])
  })

  it('sin texto devuelve los más recientes, respetando el límite', async () => {
    for (let i = 0; i < 4; i++) await named(`Lote ${i}`, `lote${i}@x.com`)
    expect(await searchCustomers(deps(), frontDeskActor, '', 3)).toHaveLength(3)
  })

  it('una cadena de inyección SQL se trata como texto', async () => {
    expect(await searchCustomers(deps(), frontDeskActor, "'; drop table customer; --")).toEqual([])
    expect((await db.sql`select count(*)::int as n from customer`)[0]?.n).toBeGreaterThan(0)
  })

  it('clientes y coach NO pueden buscar ni ver estados de crédito', async () => {
    const c = await seedCustomer(db.sql)
    for (const actor of [actorFor(c), coachActor]) {
      expect(await code(searchCustomers(deps(), actor, ''))).toBe('FORBIDDEN')
      expect(await code(getCreditStatement(deps(), actor, c))).toBe('FORBIDDEN')
    }
  })
})

describe('getCreditStatement', () => {
  it('lista lotes con saldo y movimientos con quién los hizo', async () => {
    const c = await seedCustomer(db.sql)
    const staff = crypto.randomUUID()
    await db.sql`insert into app_user (id, email, full_name, role, email_verified_at) values (${staff}, ${`${staff}@x.com`}, 'Rosa Recepción', 'front_desk', now())`
    await adjustCredits(deps(), {
      actor: { ...adminActor, userId: staff },
      customerId: c,
      delta: 2,
      reason: 'Regalo de bienvenida',
      idempotencyKey: key(),
    })
    const st = await getCreditStatement(deps(), frontDeskActor, c)
    expect(st.lots).toHaveLength(1)
    expect(st.lots[0]?.available).toBe(2)
    expect(st.entries[0]).toMatchObject({
      kind: 'adjustment',
      credits: 2,
      reason: 'Regalo de bienvenida',
      by: 'Rosa Recepción',
    })
  })

  it('un lote agotado no aparece; id inválido = CUSTOMER_NOT_FOUND', async () => {
    const c = await seedCustomer(db.sql)
    await adjust(c, 2)
    await adjust(c, -2)
    expect((await getCreditStatement(deps(), frontDeskActor, c)).lots).toEqual([])
    expect(await code(getCreditStatement(deps(), frontDeskActor, 'x'))).toBe('CUSTOMER_NOT_FOUND')
  })
})

describe('getCustomerName', () => {
  it('el cliente ve su propio nombre; el equipo el de cualquiera; un cliente NO el de otro', async () => {
    const a = await seedCustomer(db.sql, 'Valeria Quispe')
    const b = await seedCustomer(db.sql, 'Otra Persona')
    expect(await getCustomerName(deps(), actorFor(a), a)).toBe('Valeria Quispe')
    expect(await getCustomerName(deps(), frontDeskActor, a)).toBe('Valeria Quispe')
    expect(await code(getCustomerName(deps(), actorFor(a), b))).toBe('FORBIDDEN')
    expect(await code(getCustomerName(deps(), coachActor, a))).toBe('FORBIDDEN')
  })

  it('cliente inexistente o id inválido: null', async () => {
    expect(await getCustomerName(deps(), frontDeskActor, '00000000-0000-4000-8000-000000000000')).toBeNull()
    expect(await getCustomerName(deps(), frontDeskActor, 'no-uuid')).toBeNull()
  })
})
