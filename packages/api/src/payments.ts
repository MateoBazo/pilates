import {
  type Db,
  enqueueOutbox,
  insertLedgerEntry,
  loadLedger,
  lockCustomer,
  pgError,
  type Sql,
} from '@pilates/db'
import {
  type Actor,
  balance,
  type Clock,
  DomainError,
  normalizeEmail,
  requirePermission,
} from '@pilates/domain'

export interface PaymentDeps {
  sql: Sql
  clock: Clock
  newId?: () => string
}
const idOf = (d: PaymentDeps) => d.newId ?? (() => crypto.randomUUID())

export const paymentMethods = ['cash', 'transfer', 'qr'] as const
export type PaymentMethod = (typeof paymentMethods)[number]

/** Paquete tal como lo define el estudio (la web lo resuelve de la configuración, nunca del navegador). */
export interface SoldPackage {
  id: string
  name: string
  credits: number
  priceCents: number
  validityDays: number
}

export interface RecordPaymentInput {
  actor: Actor
  /** Repetir la misma clave devuelve el mismo pago sin duplicar créditos (doble clic, reintento de red). */
  idempotencyKey: string
  customerId: string
  package: SoldPackage
  method: PaymentMethod
  /** Número de transferencia, comprobante, etc. */
  reference?: string | undefined
}

const invalid = (msg: string) => new DomainError('PAYMENT_INVALID', msg)

function validatePackage(p: SoldPackage): void {
  const ints = [p.credits, p.priceCents, p.validityDays]
  if (!ints.every(Number.isSafeInteger) || p.credits <= 0 || p.priceCents < 0 || p.validityDays <= 0) {
    throw invalid('Paquete inválido')
  }
  if (p.credits > 1000 || p.validityDays > 3650) throw invalid('Paquete fuera de rango')
}

/**
 * Registra un cobro manual y acredita el paquete: pago + lote de créditos en UNA transacción.
 * Solo recepción/admin/owner (`payment:confirm`). Idempotente por `idempotencyKey`.
 */
export async function recordManualPayment(
  deps: PaymentDeps,
  input: RecordPaymentInput,
): Promise<{ paymentId: string; replayed: boolean }> {
  requirePermission(input.actor, 'payment:confirm')
  validatePackage(input.package)
  if (!paymentMethods.includes(input.method)) throw invalid('Método de pago inválido')
  const key = input.idempotencyKey.trim()
  if (key.length < 8 || key.length > 100) throw invalid('Clave de idempotencia inválida')
  const reference = input.reference?.trim() || null
  if (reference !== null && reference.length > 120) throw invalid('La referencia es demasiado larga')
  const newId = idOf(deps)

  return deps.sql.begin(async (tx) => {
    if (!(await lockCustomer(tx, input.customerId))) {
      throw new DomainError('CUSTOMER_NOT_FOUND', 'Cliente no encontrado')
    }
    const [prev] = await tx<{ id: string; customer_id: string; package_id: string; method: string }[]>`
      select id, customer_id, package_id, method from payment where idempotency_key = ${key}`
    if (prev) {
      // Misma clave para OTRA operación = error del cliente, no un reintento.
      if (
        prev.customer_id !== input.customerId ||
        prev.package_id !== input.package.id ||
        prev.method !== input.method
      ) {
        throw new DomainError(
          'IDEMPOTENCY_KEY_REUSED',
          'La clave de idempotencia ya se usó para otra operación',
        )
      }
      return { paymentId: prev.id, replayed: true }
    }

    const now = deps.clock.now()
    const paymentId = newId()
    const lotId = newId()
    try {
      await tx`
        insert into payment (id, customer_id, lot_id, package_id, package_name, credits, amount_cents,
                             method, reference, received_by, idempotency_key, created_at)
        values (${paymentId}, ${input.customerId}, ${lotId}, ${input.package.id}, ${input.package.name},
                ${input.package.credits}, ${input.package.priceCents}, ${input.method}, ${reference},
                ${input.actor.userId}, ${key}, ${now})`
    } catch (e) {
      const { code } = pgError(e)
      if (code === '23505') throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Operación duplicada')
      throw e
    }
    await insertLedgerEntry(
      tx,
      input.customerId,
      {
        id: newId(),
        lotId,
        kind: 'purchase',
        credits: input.package.credits,
        expiresAt: new Date(now.getTime() + input.package.validityDays * 86_400_000),
        reason: `Pago ${input.method}: ${input.package.name}`,
        occurredAt: now,
      },
      input.actor.userId,
    )
    await enqueueOutbox(tx, {
      id: newId(),
      kind: 'payment_recorded',
      customerId: input.customerId,
      payload: {
        packageName: input.package.name,
        credits: input.package.credits,
        amountCents: input.package.priceCents,
        method: input.method,
        expiresAt: new Date(now.getTime() + input.package.validityDays * 86_400_000).toISOString(),
      },
      dedupeKey: `payment_recorded:${paymentId}`,
      now,
    })
    return { paymentId, replayed: false }
  })
}

/**
 * Anula un pago cargado por error. Solo admin/owner (`credits:adjust`), con motivo. Solo si NADIE usó ni
 * perdió créditos de ese paquete: si ya hay movimientos, hay que ajustar a mano (no se reescribe la historia).
 */
export async function voidPayment(
  deps: PaymentDeps,
  input: { actor: Actor; paymentId: string; reason: string },
): Promise<void> {
  requirePermission(input.actor, 'credits:adjust')
  const reason = input.reason.trim()
  if (reason.length < 3 || reason.length > 200) throw invalid('Indica el motivo de la anulación')
  const newId = idOf(deps)
  if (!UUID.test(input.paymentId)) throw new DomainError('PAYMENT_NOT_FOUND', 'Pago no encontrado')

  await deps.sql.begin(async (tx) => {
    // Orden de locks: cliente → pago (igual que al registrar).
    const [owner] = await tx<
      { customer_id: string }[]
    >`select customer_id from payment where id = ${input.paymentId}`
    if (!owner) throw new DomainError('PAYMENT_NOT_FOUND', 'Pago no encontrado')
    await lockCustomer(tx, owner.customer_id)
    const [p] = await tx<{ lot_id: string; credits: number; voided_at: Date | null }[]>`
      select lot_id, credits, voided_at from payment where id = ${input.paymentId} for update`
    if (!p) throw new DomainError('PAYMENT_NOT_FOUND', 'Pago no encontrado')
    if (p.voided_at) throw new DomainError('PAYMENT_ALREADY_VOIDED', 'El pago ya está anulado')

    const [lot] = await tx<{ remaining: string; entries: string }[]>`
      select coalesce(sum(credits), 0)::text as remaining, count(*)::text as entries
      from credit_ledger where lot_id = ${p.lot_id}`
    if (Number(lot?.remaining) !== p.credits || Number(lot?.entries) !== 1) {
      throw new DomainError('PAYMENT_CREDITS_USED', 'Ya se usaron créditos de este pago')
    }

    const now = deps.clock.now()
    await insertLedgerEntry(
      tx,
      owner.customer_id,
      {
        id: newId(),
        lotId: p.lot_id,
        kind: 'adjustment',
        credits: -p.credits,
        reason: `Pago anulado: ${reason}`,
        occurredAt: now,
      },
      input.actor.userId,
    )
    await tx`update payment set voided_at = ${now}, voided_by = ${input.actor.userId}, void_reason = ${reason}
             where id = ${input.paymentId}`
  })
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface CustomerLookup {
  customerId: string
  fullName: string
  email: string | null
  phone: string
  credits: number
}

async function summarize(tx: Db, clock: Clock, c: CustomerRow): Promise<CustomerLookup> {
  const ledger = await loadLedger(tx, c.id)
  return {
    customerId: c.id,
    fullName: c.full_name,
    email: c.email,
    phone: c.phone,
    credits: balance(ledger, clock.now()),
  }
}
type CustomerRow = { id: string; full_name: string; email: string | null; phone: string }

/** Recepción busca a un cliente por correo exacto para cobrarle. */
export async function findCustomerByEmail(
  deps: Pick<PaymentDeps, 'sql' | 'clock'>,
  actor: Actor,
  rawEmail: string,
): Promise<CustomerLookup | null> {
  requirePermission(actor, 'credits:view:any')
  const email = normalizeEmail(rawEmail)
  if (email.length === 0 || email.length > 254) return null
  return deps.sql.begin(async (tx) => {
    const [c] = await tx<CustomerRow[]>`
      select id, full_name, email, phone from customer where lower(email) = ${email} limit 1`
    return c ? summarize(tx, deps.clock, c) : null
  })
}

/** Datos y saldo de un cliente por id (para la pantalla de cobro; el id va en la URL, no el correo). */
export async function getCustomerSummary(
  deps: Pick<PaymentDeps, 'sql' | 'clock'>,
  actor: Actor,
  customerId: string,
): Promise<CustomerLookup | null> {
  requirePermission(actor, 'credits:view:any')
  if (!UUID.test(customerId)) return null
  return deps.sql.begin(async (tx) => {
    const [c] = await tx<
      CustomerRow[]
    >`select id, full_name, email, phone from customer where id = ${customerId}`
    return c ? summarize(tx, deps.clock, c) : null
  })
}

export interface PaymentView {
  id: string
  packageName: string
  credits: number
  amountCents: number
  method: PaymentMethod
  reference: string | null
  receivedBy: string
  createdAt: Date
  voided: boolean
}

/** Últimos pagos de un cliente (recepción/admin). */
export async function listPayments(
  deps: Pick<PaymentDeps, 'sql'>,
  actor: Actor,
  customerId: string,
  limit = 20,
): Promise<PaymentView[]> {
  requirePermission(actor, 'credits:view:any')
  const rows = await deps.sql<
    {
      id: string
      package_name: string
      credits: number
      amount_cents: number
      method: PaymentMethod
      reference: string | null
      received_by: string
      created_at: Date
      voided_at: Date | null
    }[]
  >`select id, package_name, credits, amount_cents, method, reference, received_by, created_at, voided_at
    from payment where customer_id = ${customerId} order by created_at desc, id limit ${Math.min(limit, 100)}`
  return rows.map((r) => ({
    id: r.id,
    packageName: r.package_name,
    credits: r.credits,
    amountCents: r.amount_cents,
    method: r.method,
    reference: r.reference,
    receivedBy: r.received_by,
    createdAt: r.created_at,
    voided: r.voided_at !== null,
  }))
}
