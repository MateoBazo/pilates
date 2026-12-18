import { DomainError } from '../errors'

/**
 * Libro mayor de créditos (STANDARDS §5.5): append-only. El saldo NO es un campo, es la suma.
 *
 * Un "lote" (lot) nace con una entrada que trae `expiresAt` (compra o ajuste positivo).
 * Todas las demás entradas del lote lo referencian por `lotId`.
 */
export type LedgerKind = 'purchase' | 'use' | 'refund' | 'expiry' | 'adjustment'

export interface LedgerEntry {
  readonly id: string
  readonly lotId: string
  readonly kind: LedgerKind
  /** Con signo: compra/reembolso/ajuste+ suman; uso/vencimiento/ajuste− restan. Nunca 0. */
  readonly credits: number
  /** Solo en la entrada que crea el lote. */
  readonly expiresAt?: Date | undefined
  readonly bookingId?: string | undefined
  readonly reason?: string | undefined
  readonly occurredAt: Date
}

export interface Lot {
  readonly lotId: string
  readonly expiresAt: Date
  readonly available: number
  readonly expired: boolean
}

export interface Allocation {
  readonly lotId: string
  readonly credits: number
}

const invalid = (msg: string) => new DomainError('LEDGER_INVALID_ENTRY', msg)

/** Mismas reglas que los CHECK de la tabla `credit_ledger`. */
export function validateEntry(e: LedgerEntry): void {
  if (!Number.isSafeInteger(e.credits) || e.credits === 0)
    throw invalid('credits debe ser un entero distinto de 0')
  switch (e.kind) {
    case 'purchase':
      if (e.credits <= 0 || !e.expiresAt) throw invalid('purchase: credits > 0 y expiresAt obligatorio')
      break
    case 'use':
      if (e.credits >= 0 || !e.bookingId) throw invalid('use: credits < 0 y bookingId obligatorio')
      break
    case 'refund':
      if (e.credits <= 0 || !e.bookingId) throw invalid('refund: credits > 0 y bookingId obligatorio')
      break
    case 'expiry':
      if (e.credits >= 0) throw invalid('expiry: credits < 0')
      break
    case 'adjustment':
      if (!e.reason) throw invalid('adjustment: el motivo es obligatorio')
      if (e.credits > 0 && !e.expiresAt) throw invalid('adjustment positivo: expiresAt obligatorio')
      break
  }
}

export function lots(entries: readonly LedgerEntry[], now: Date): Lot[] {
  const byLot = new Map<string, { expiresAt?: Date; available: number }>()
  for (const e of entries) {
    const lot = byLot.get(e.lotId) ?? { available: 0 }
    lot.available += e.credits
    if (e.expiresAt) lot.expiresAt = e.expiresAt
    byLot.set(e.lotId, lot)
  }
  const result: Lot[] = []
  for (const [lotId, l] of byLot) {
    if (!l.expiresAt) throw invalid(`El lote ${lotId} no tiene entrada de creación (expiresAt)`)
    result.push({
      lotId,
      expiresAt: l.expiresAt,
      available: l.available,
      expired: l.expiresAt.getTime() <= now.getTime(),
    })
  }
  // FIFO: el que vence primero se usa primero (desempate estable por lotId)
  return result.sort(
    (a, b) => a.expiresAt.getTime() - b.expiresAt.getTime() || a.lotId.localeCompare(b.lotId),
  )
}

/** Créditos utilizables ahora: suma de los lotes vigentes. */
export function balance(entries: readonly LedgerEntry[], now: Date): number {
  return lots(entries, now)
    .filter((l) => !l.expired)
    .reduce((sum, l) => sum + l.available, 0)
}

/** Decide de qué lotes salen `count` créditos (FIFO por vencimiento). No escribe nada. */
export function planConsume(entries: readonly LedgerEntry[], now: Date, count: number): Allocation[] {
  if (!Number.isSafeInteger(count) || count <= 0) throw invalid('count debe ser un entero positivo')
  let remaining = count
  const allocations: Allocation[] = []
  for (const lot of lots(entries, now)) {
    if (lot.expired || lot.available <= 0) continue
    const take = Math.min(lot.available, remaining)
    allocations.push({ lotId: lot.lotId, credits: take })
    remaining -= take
    if (remaining === 0) return allocations
  }
  throw new DomainError('CREDITS_INSUFFICIENT', `Créditos insuficientes: se necesitan ${count}`)
}

/** Entradas de vencimiento para los lotes ya vencidos que todavía tienen saldo. */
export function expiryEntries(
  entries: readonly LedgerEntry[],
  now: Date,
  newId: () => string,
): LedgerEntry[] {
  return lots(entries, now)
    .filter((l) => l.expired && l.available > 0)
    .map((l) => ({ id: newId(), lotId: l.lotId, kind: 'expiry', credits: -l.available, occurredAt: now }))
}

/**
 * Entradas de reembolso para una reserva: devuelve a cada lote lo que esa reserva consumió y
 * todavía no se devolvió. Llamarlo dos veces seguidas no devuelve dos veces.
 */
export function refundEntries(
  entries: readonly LedgerEntry[],
  bookingId: string,
  now: Date,
  newId: () => string,
): LedgerEntry[] {
  const net = new Map<string, number>()
  for (const e of entries) {
    if (e.bookingId !== bookingId) continue
    if (e.kind === 'use' || e.kind === 'refund') net.set(e.lotId, (net.get(e.lotId) ?? 0) + e.credits)
  }
  const result: LedgerEntry[] = []
  for (const [lotId, n] of net) {
    if (n < 0) result.push({ id: newId(), lotId, kind: 'refund', credits: -n, bookingId, occurredAt: now })
  }
  return result
}
