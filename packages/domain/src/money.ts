/** Dinero siempre en enteros de la unidad menor (centavos). Nunca float (STANDARDS §2.5). */
export type Currency = 'BOB'

export interface Money {
  readonly amount: number
  readonly currency: Currency
}

export function money(amount: number, currency: Currency = 'BOB'): Money {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError(`El monto debe ser un entero en la unidad menor, recibido: ${amount}`)
  }
  return { amount, currency }
}

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) {
    throw new TypeError(`No se pueden sumar monedas distintas: ${a.currency} y ${b.currency}`)
  }
  return money(a.amount + b.amount, a.currency)
}
