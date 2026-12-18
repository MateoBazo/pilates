import { describe, expect, it } from 'vitest'
import { addMoney, money } from './money'

describe('Money', () => {
  it('crea montos enteros en BOB por defecto', () => {
    expect(money(15000)).toEqual({ amount: 15000, currency: 'BOB' })
  })

  it.each([0.1, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])(
    'rechaza %s (no es un entero seguro)',
    (v) => {
      expect(() => money(v)).toThrow(RangeError)
    },
  )

  it('suma sin errores de coma flotante', () => {
    expect(addMoney(money(10), money(20)).amount).toBe(30)
  })

  it('rechaza sumar monedas distintas', () => {
    const usd = { amount: 1, currency: 'USD' } as unknown as ReturnType<typeof money>
    expect(() => addMoney(money(1), usd)).toThrow(TypeError)
  })
})
