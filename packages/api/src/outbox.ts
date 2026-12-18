import { claimDueEvents, markOutboxFailed, markOutboxSent, markOutboxSkipped, type Sql } from '@pilates/db'
import { type Actor, type Clock, requirePermission } from '@pilates/domain'
import { InvalidEventPayload, type Notifier, renderEventEmail } from '@pilates/notifications'

export interface OutboxDeps {
  sql: Sql
  clock: Clock
  notifier: Pick<Notifier, 'sendEmail'>
  studioName: string
  /** Zona horaria del estudio: las horas del correo salen en su hora local. */
  timezone: string
  /** El operador ve el detalle del fallo en su log; en la base solo queda un código estable (sin direcciones). */
  onError?: (error: unknown, eventId: string) => void
}

export interface OutboxOptions {
  batchSize?: number
  /** Cuánto tiempo reserva un worker los avisos que tomó. Si se cae, vencen y otro los toma. */
  lockMs?: number
  /** Intentos totales antes de dejar el aviso en `failed` (para revisión del operador). */
  maxAttempts?: number
}

export interface OutboxResult {
  sent: number
  retried: number
  failed: number
  skipped: number
}

/** Espera tras el fallo N (1 = primero): 1 min, 5 min, 30 min, 2 h, 6 h. */
const BACKOFF_MINUTES = [1, 5, 30, 120, 360]

export function retryDelayMs(failedAttempts: number): number {
  const m = BACKOFF_MINUTES[Math.min(failedAttempts, BACKOFF_MINUTES.length) - 1] ?? 360
  return m * 60_000
}

/**
 * Envía los avisos pendientes. Es seguro correrlo desde varios procesos a la vez (cada aviso lo toma uno solo).
 * Garantía: al menos una vez. Si el proceso muere justo después de enviar y antes de anotarlo, el aviso se
 * reenvía al vencer su reserva: preferible a perder un aviso.
 */
export async function processOutbox(deps: OutboxDeps, opts: OutboxOptions = {}): Promise<OutboxResult> {
  const batchSize = opts.batchSize ?? 20
  const lockMs = opts.lockMs ?? 120_000
  const maxAttempts = opts.maxAttempts ?? 6
  const result: OutboxResult = { sent: 0, retried: 0, failed: 0, skipped: 0 }

  const events = await deps.sql.begin((tx) => claimDueEvents(tx, deps.clock.now(), batchSize, lockMs))
  for (const ev of events) {
    const mark = <T>(fn: (tx: Parameters<Parameters<Sql['begin']>[1]>[0]) => Promise<T>) => deps.sql.begin(fn)
    if (!ev.email) {
      await mark((tx) => markOutboxSkipped(tx, ev.id, 'NO_EMAIL'))
      result.skipped++
      continue
    }
    try {
      const email = renderEventEmail(ev.kind, ev.payload, {
        studioName: deps.studioName,
        timezone: deps.timezone,
        customerName: ev.fullName,
      })
      await deps.notifier.sendEmail(ev.email, email)
      await mark((tx) => markOutboxSent(tx, ev.id, deps.clock.now()))
      result.sent++
    } catch (e) {
      deps.onError?.(e, ev.id)
      if (e instanceof InvalidEventPayload) {
        await mark((tx) => markOutboxFailed(tx, ev.id, null, 'INVALID_PAYLOAD')) // reintentar no lo arregla
        result.failed++
        continue
      }
      const attempts = ev.attempts + 1
      const giveUp = attempts >= maxAttempts
      await mark((tx) =>
        markOutboxFailed(
          tx,
          ev.id,
          giveUp ? null : new Date(deps.clock.now().getTime() + retryDelayMs(attempts)),
          'SEND_FAILED',
        ),
      )
      if (giveUp) result.failed++
      else result.retried++
    }
  }
  return result
}

export interface OutboxHealth {
  /** Avisos esperando (o reintentándose). */
  pending: number
  /** Avisos que agotaron sus intentos o venían corruptos: alguien debe revisar el correo (SMTP) del estudio. */
  failed: number
}

/** Estado de la bandeja para el dueño del estudio (`studio:settings`): así un correo roto no pasa desapercibido. */
export async function getOutboxHealth(deps: { sql: Sql }, actor: Actor): Promise<OutboxHealth> {
  requirePermission(actor, 'studio:settings')
  const [r] = await deps.sql<{ pending: string; failed: string }[]>`
    select count(*) filter (where status = 'pending')::text as pending,
           count(*) filter (where status = 'failed')::text as failed
    from outbox_event`
  return { pending: Number(r?.pending ?? 0), failed: Number(r?.failed ?? 0) }
}
