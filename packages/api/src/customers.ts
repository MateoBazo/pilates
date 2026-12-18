import { insertLedgerEntry, loadLedger, lockCustomer, type Sql } from '@pilates/db'
import {
  type Actor,
  type Clock,
  DomainError,
  type Lot,
  lots,
  planConsume,
  requireAccess,
  requirePermission,
} from '@pilates/domain'

export interface CustomerDeps {
  sql: Sql
  clock: Clock
  newId?: () => string
}
const idOf = (d: Pick<CustomerDeps, 'newId'>) => d.newId ?? (() => crypto.randomUUID())
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface CustomerListItem {
  customerId: string
  fullName: string
  email: string | null
  phone: string
  createdAt: Date
}

/** Busca clientes por nombre, correo o celular (equipo con `credits:view:any`). Sin texto: los más recientes. */
export async function searchCustomers(
  deps: Pick<CustomerDeps, 'sql'>,
  actor: Actor,
  rawQuery: string,
  limit = 30,
): Promise<CustomerListItem[]> {
  requirePermission(actor, 'credits:view:any')
  const query = rawQuery.trim().slice(0, 100)
  // Los comodines de LIKE que escribe la persona se toman literales (no es un buscador de patrones).
  const pattern = `%${query.replace(/[\\%_]/g, '\\$&')}%`
  const rows = await deps.sql<
    { id: string; full_name: string; email: string | null; phone: string; created_at: Date }[]
  >`select id, full_name, email, phone, created_at from customer
    where ${query === ''} or full_name ilike ${pattern} or email ilike ${pattern} or phone ilike ${pattern}
    order by created_at desc, id limit ${Math.min(Math.max(limit, 1), 100)}`
  return rows.map((r) => ({
    customerId: r.id,
    fullName: r.full_name,
    email: r.email,
    phone: r.phone,
    createdAt: r.created_at,
  }))
}

export interface StatementEntry {
  kind: string
  credits: number
  reason: string | null
  by: string | null
  occurredAt: Date
}

export interface CreditStatement {
  /** Lotes con saldo (vigentes y vencidos con saldo sin liquidar), el que vence primero va primero. */
  lots: Lot[]
  /** Movimientos más recientes primero. */
  entries: StatementEntry[]
}

/** Estado de créditos de un cliente: lotes y últimos movimientos (con quién hizo cada ajuste/cobro). */
export async function getCreditStatement(
  deps: CustomerDeps,
  actor: Actor,
  customerId: string,
  limit = 50,
): Promise<CreditStatement> {
  requirePermission(actor, 'credits:view:any')
  if (!UUID.test(customerId)) throw new DomainError('CUSTOMER_NOT_FOUND', 'Cliente no encontrado')
  return deps.sql.begin(async (tx) => {
    const ledger = await loadLedger(tx, customerId)
    const entries = await tx<
      { kind: string; credits: number; reason: string | null; by: string | null; occurred_at: Date }[]
    >`select l.kind, l.credits, l.reason, u.full_name as by, l.occurred_at
      from credit_ledger l left join app_user u on u.id::text = l.actor
      where l.customer_id = ${customerId} order by l.occurred_at desc, l.id desc limit ${Math.min(limit, 200)}`
    return {
      lots: lots(ledger, deps.clock.now()).filter((l) => l.available > 0),
      entries: entries.map((e) => ({
        kind: e.kind,
        credits: e.credits,
        reason: e.reason,
        by: e.by,
        occurredAt: e.occurred_at,
      })),
    }
  })
}

export interface AdjustCreditsInput {
  actor: Actor
  customerId: string
  /** Positivo regala créditos (lote nuevo); negativo los quita (FIFO por vencimiento). Nunca 0. */
  delta: number
  reason: string
  /** Solo para ajustes positivos: días de vigencia del lote nuevo (por defecto 30). */
  validityDays?: number | undefined
  /** Repetir la misma clave no aplica el ajuste dos veces. */
  idempotencyKey: string
}

const MAX_ADJUST = 200
const invalid = (msg: string) => new DomainError('LEDGER_INVALID_ENTRY', msg)

/**
 * Ajuste manual de créditos (regalo, compensación, corrección). Solo admin/owner (`credits:adjust`), con
 * motivo. Positivo = lote nuevo con vencimiento; negativo = se descuenta de los lotes vigentes y falla con
 * CREDITS_INSUFFICIENT si no alcanza (nunca deja saldo negativo). Idempotente por clave.
 */
export async function adjustCredits(
  deps: CustomerDeps,
  input: AdjustCreditsInput,
): Promise<{ replayed: boolean }> {
  requirePermission(input.actor, 'credits:adjust')
  if (!Number.isInteger(input.delta) || input.delta === 0 || Math.abs(input.delta) > MAX_ADJUST) {
    throw invalid(`El ajuste debe ser un entero distinto de 0 (máximo ${MAX_ADJUST})`)
  }
  const reason = input.reason.trim()
  if (reason.length < 3 || reason.length > 200) throw invalid('Indica el motivo del ajuste')
  const validityDays = input.validityDays ?? 30
  if (input.delta > 0 && (!Number.isInteger(validityDays) || validityDays < 1 || validityDays > 3650)) {
    throw invalid('La vigencia debe estar entre 1 y 3650 días')
  }
  const key = input.idempotencyKey.trim()
  if (key.length < 8 || key.length > 100) throw invalid('Clave de idempotencia inválida')
  if (!UUID.test(input.customerId)) throw new DomainError('CUSTOMER_NOT_FOUND', 'Cliente no encontrado')
  const newId = idOf(deps)
  const dbKey = `adjust:${key}`

  return deps.sql.begin(async (tx) => {
    if (!(await lockCustomer(tx, input.customerId))) {
      throw new DomainError('CUSTOMER_NOT_FOUND', 'Cliente no encontrado')
    }
    const claimed = await tx`
      insert into idempotency_key (key, customer_id) values (${dbKey}, ${input.customerId})
      on conflict (key) do nothing returning key`
    if (claimed.length === 0) {
      const [prev] = await tx<
        { customer_id: string }[]
      >`select customer_id from idempotency_key where key = ${dbKey}`
      if (prev?.customer_id !== input.customerId) {
        throw new DomainError(
          'IDEMPOTENCY_KEY_REUSED',
          'La clave de idempotencia ya se usó para otra operación',
        )
      }
      return { replayed: true }
    }

    const now = deps.clock.now()
    const actorId = input.actor.userId
    if (input.delta > 0) {
      await insertLedgerEntry(
        tx,
        input.customerId,
        {
          id: newId(),
          lotId: newId(),
          kind: 'adjustment',
          credits: input.delta,
          expiresAt: new Date(now.getTime() + validityDays * 86_400_000),
          reason,
          occurredAt: now,
        },
        actorId,
      )
    } else {
      const ledger = await loadLedger(tx, input.customerId)
      for (const a of planConsume(ledger, now, -input.delta)) {
        await insertLedgerEntry(
          tx,
          input.customerId,
          { id: newId(), lotId: a.lotId, kind: 'adjustment', credits: -a.credits, reason, occurredAt: now },
          actorId,
        )
      }
    }
    await tx`update idempotency_key set result = ${tx.json({ delta: input.delta })} where key = ${dbKey}`
    return { replayed: false }
  })
}

/** Nombre del cliente. Él mismo (para armar mensajes a su nombre) o el equipo con `credits:view:any`. */
export async function getCustomerName(
  deps: Pick<CustomerDeps, 'sql'>,
  actor: Actor,
  customerId: string,
): Promise<string | null> {
  requireAccess(actor, 'credits:view', customerId)
  if (!UUID.test(customerId)) return null
  const [c] = await deps.sql<{ full_name: string }[]>`select full_name from customer where id = ${customerId}`
  return c?.full_name ?? null
}
