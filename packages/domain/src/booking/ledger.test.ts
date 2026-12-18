import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  balance,
  expiryEntries,
  type LedgerEntry,
  lots,
  planConsume,
  refundEntries,
  validateEntry,
} from './ledger'

const T0 = new Date('2026-01-01T00:00:00Z')
const day = (n: number) => new Date(T0.getTime() + n * 86_400_000)

let seq = 0
const newId = () => `id-${++seq}`

const purchase = (lotId: string, credits: number, expiresInDays: number): LedgerEntry => ({
  id: newId(),
  lotId,
  kind: 'purchase',
  credits,
  expiresAt: day(expiresInDays),
  occurredAt: T0,
})
const use = (lotId: string, bookingId: string): LedgerEntry => ({
  id: newId(),
  lotId,
  kind: 'use',
  credits: -1,
  bookingId,
  occurredAt: T0,
})

describe('ledger: saldo y lotes', () => {
  it('el saldo es la suma de los lotes vigentes', () => {
    const e = [purchase('A', 8, 30), purchase('B', 4, 60), use('A', 'b1')]
    expect(balance(e, day(1))).toBe(11)
  })

  it('un lote vencido no cuenta en el saldo', () => {
    const e = [purchase('A', 8, 10), purchase('B', 4, 60)]
    expect(balance(e, day(10))).toBe(4) // vence en el instante exacto: ya no es utilizable
    expect(balance(e, day(9))).toBe(12)
  })

  it('lots() ordena por vencimiento (FIFO) con desempate estable', () => {
    const e = [purchase('Z', 1, 30), purchase('B', 1, 5), purchase('A', 1, 5)]
    expect(lots(e, T0).map((l) => l.lotId)).toEqual(['A', 'B', 'Z'])
  })

  it('un lote sin entrada de creación es un error de integridad', () => {
    expect(() => lots([use('X', 'b1')], T0)).toThrowError(
      expect.objectContaining({ code: 'LEDGER_INVALID_ENTRY' }),
    )
  })
})

describe('ledger: consumo FIFO', () => {
  it('consume primero del lote que vence antes', () => {
    const e = [purchase('tarde', 5, 60), purchase('pronto', 5, 10)]
    expect(planConsume(e, day(1), 1)).toEqual([{ lotId: 'pronto', credits: 1 }])
  })

  it('reparte entre lotes cuando el primero no alcanza', () => {
    const e = [purchase('A', 1, 10), purchase('B', 5, 20)]
    expect(planConsume(e, day(1), 3)).toEqual([
      { lotId: 'A', credits: 1 },
      { lotId: 'B', credits: 2 },
    ])
  })

  it('omite lotes vencidos y lotes agotados', () => {
    const e = [
      purchase('vencido', 5, 1),
      purchase('agotado', 1, 10),
      use('agotado', 'b1'),
      purchase('ok', 2, 30),
    ]
    expect(planConsume(e, day(2), 1)).toEqual([{ lotId: 'ok', credits: 1 }])
  })

  it('sin créditos suficientes lanza CREDITS_INSUFFICIENT', () => {
    expect(() => planConsume([purchase('A', 1, 10)], day(1), 2)).toThrowError(
      expect.objectContaining({ code: 'CREDITS_INSUFFICIENT' }),
    )
    expect(() => planConsume([], day(1), 1)).toThrowError(
      expect.objectContaining({ code: 'CREDITS_INSUFFICIENT' }),
    )
  })

  it.each([0, -1, 1.5])('rechaza count inválido (%s)', (n) => {
    expect(() => planConsume([purchase('A', 5, 10)], day(1), n)).toThrowError(
      expect.objectContaining({ code: 'LEDGER_INVALID_ENTRY' }),
    )
  })
})

describe('ledger: vencimientos y reembolsos', () => {
  it('genera entradas de vencimiento solo para lotes vencidos con saldo', () => {
    const e = [
      purchase('A', 4, 5),
      use('A', 'b1'),
      purchase('B', 2, 5),
      use('B', 'b2'),
      use('B', 'b3'),
      purchase('C', 3, 90),
    ]
    const out = expiryEntries(e, day(6), newId)
    expect(out.map((x) => [x.lotId, x.credits, x.kind])).toEqual([['A', -3, 'expiry']])
    expect(balance([...e, ...out], day(6))).toBe(3)
    // idempotente: aplicarlo otra vez no genera nada
    expect(expiryEntries([...e, ...out], day(6), newId)).toEqual([])
  })

  it('el reembolso devuelve al mismo lote del que salió el crédito', () => {
    const e = [purchase('A', 1, 10), purchase('B', 1, 20), use('A', 'b1')]
    const r = refundEntries(e, 'b1', day(2), newId)
    expect(r.map((x) => [x.lotId, x.credits, x.kind])).toEqual([['A', 1, 'refund']])
  })

  it('reembolsar dos veces la misma reserva no devuelve dos veces', () => {
    const e = [purchase('A', 1, 10), use('A', 'b1')]
    const first = refundEntries(e, 'b1', day(2), newId)
    expect(first).toHaveLength(1)
    expect(refundEntries([...e, ...first], 'b1', day(2), newId)).toEqual([])
  })

  it('una reserva sin consumo no genera reembolso', () => {
    expect(refundEntries([purchase('A', 1, 10)], 'bX', day(1), newId)).toEqual([])
  })

  it('reembolsa por separado lo consumido de varios lotes', () => {
    const e = [purchase('A', 1, 10), purchase('B', 1, 20), use('A', 'b1'), use('B', 'b1')]
    expect(
      refundEntries(e, 'b1', day(1), newId)
        .map((x) => x.lotId)
        .sort(),
    ).toEqual(['A', 'B'])
  })

  it('un crédito reembolsado a un lote ya vencido no vuelve a ser utilizable', () => {
    const e = [purchase('A', 1, 5), use('A', 'b1')]
    const r = refundEntries(e, 'b1', day(6), newId)
    expect(balance([...e, ...r], day(6))).toBe(0)
  })
})

describe('ledger: validación de entradas (espejo de los CHECK de la DB)', () => {
  const base = { id: 'x', lotId: 'L', occurredAt: T0 }
  const bad: Array<[string, LedgerEntry]> = [
    ['credits 0', { ...base, kind: 'purchase', credits: 0, expiresAt: day(1) }],
    ['credits fraccionario', { ...base, kind: 'purchase', credits: 1.5, expiresAt: day(1) }],
    ['purchase sin expiresAt', { ...base, kind: 'purchase', credits: 1 }],
    ['purchase negativa', { ...base, kind: 'purchase', credits: -1, expiresAt: day(1) }],
    ['use positivo', { ...base, kind: 'use', credits: 1, bookingId: 'b' }],
    ['use sin bookingId', { ...base, kind: 'use', credits: -1 }],
    ['refund negativo', { ...base, kind: 'refund', credits: -1, bookingId: 'b' }],
    ['refund sin bookingId', { ...base, kind: 'refund', credits: 1 }],
    ['expiry positivo', { ...base, kind: 'expiry', credits: 1 }],
    ['adjustment sin motivo', { ...base, kind: 'adjustment', credits: -1 }],
    ['adjustment positivo sin expiresAt', { ...base, kind: 'adjustment', credits: 1, reason: 'cortesía' }],
  ]
  it.each(bad)('rechaza: %s', (_n, entry) => {
    expect(() => validateEntry(entry)).toThrowError(expect.objectContaining({ code: 'LEDGER_INVALID_ENTRY' }))
  })

  it('acepta una entrada de cada tipo bien formada', () => {
    const ok: LedgerEntry[] = [
      { ...base, kind: 'purchase', credits: 8, expiresAt: day(30) },
      { ...base, kind: 'use', credits: -1, bookingId: 'b' },
      { ...base, kind: 'refund', credits: 1, bookingId: 'b' },
      { ...base, kind: 'expiry', credits: -2 },
      { ...base, kind: 'adjustment', credits: 2, reason: 'cortesía', expiresAt: day(30) },
      { ...base, kind: 'adjustment', credits: -1, reason: 'error de carga' },
    ]
    for (const e of ok) expect(() => validateEntry(e)).not.toThrow()
  })
})

describe('ledger: invariantes (property-based, STANDARDS §11.3)', () => {
  type Op =
    | { t: 'buy'; credits: number; days: number }
    | { t: 'use' }
    | { t: 'cancel'; pick: number }
    | { t: 'tick'; days: number }
    | { t: 'expire' }

  const opArb: fc.Arbitrary<Op> = fc.oneof(
    fc.record({
      t: fc.constant('buy' as const),
      credits: fc.integer({ min: 1, max: 12 }),
      days: fc.integer({ min: 1, max: 60 }),
    }),
    fc.record({ t: fc.constant('use' as const) }),
    fc.record({ t: fc.constant('cancel' as const), pick: fc.nat(50) }),
    fc.record({ t: fc.constant('tick' as const), days: fc.integer({ min: 0, max: 40 }) }),
    fc.record({ t: fc.constant('expire' as const) }),
  )

  it('con cualquier secuencia de operaciones: ningún lote queda negativo, el saldo nunca es negativo y no se devuelve más de lo usado', () => {
    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 60 }), (ops) => {
        let entries: LedgerEntry[] = []
        let now = T0
        let n = 0
        const id = () => `p-${++n}`
        const bookings: string[] = []

        for (const op of ops) {
          if (op.t === 'buy') {
            entries.push({
              id: id(),
              lotId: `lot-${id()}`,
              kind: 'purchase',
              credits: op.credits,
              expiresAt: new Date(now.getTime() + op.days * 86_400_000),
              occurredAt: now,
            })
          } else if (op.t === 'use') {
            try {
              const bookingId = `bk-${id()}`
              for (const a of planConsume(entries, now, 1)) {
                entries.push({
                  id: id(),
                  lotId: a.lotId,
                  kind: 'use',
                  credits: -a.credits,
                  bookingId,
                  occurredAt: now,
                })
              }
              bookings.push(bookingId)
            } catch {
              // créditos insuficientes: es un resultado válido
            }
          } else if (op.t === 'cancel' && bookings.length > 0) {
            const b = bookings[op.pick % bookings.length]
            if (b) entries = [...entries, ...refundEntries(entries, b, now, id)]
          } else if (op.t === 'tick') {
            now = new Date(now.getTime() + op.days * 86_400_000)
          } else if (op.t === 'expire') {
            entries = [...entries, ...expiryEntries(entries, now, id)]
          }

          for (const lot of lots(entries, now)) expect(lot.available).toBeGreaterThanOrEqual(0)
          expect(balance(entries, now)).toBeGreaterThanOrEqual(0)
          const sumVigentes = lots(entries, now)
            .filter((l) => !l.expired)
            .reduce((s, l) => s + l.available, 0)
          expect(balance(entries, now)).toBe(sumVigentes)
        }

        // Nunca se devuelve más de lo consumido, por reserva
        for (const b of bookings) {
          const used = entries
            .filter((e) => e.bookingId === b && e.kind === 'use')
            .reduce((s, e) => s - e.credits, 0)
          const refunded = entries
            .filter((e) => e.bookingId === b && e.kind === 'refund')
            .reduce((s, e) => s + e.credits, 0)
          expect(refunded).toBeLessThanOrEqual(used)
        }
      }),
      { numRuns: 300 },
    )
  })
})
