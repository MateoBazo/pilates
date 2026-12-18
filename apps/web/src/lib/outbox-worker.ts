import { processOutbox } from '@pilates/api'
import { logError } from './log'
import { container } from './server'

const g = globalThis as unknown as { __pilatesOutbox?: ReturnType<typeof setInterval> }
const EVERY_MS = 15_000

/**
 * Envía los avisos pendientes (reserva, cancelación, pago) cada 15 s. Varias instancias a la vez no duplican
 * nada (cada aviso lo toma una sola). Un fallo del correo nunca llega a quien reservó: queda en el log del
 * operador y el aviso se reintenta con espera creciente. `OUTBOX_WORKER=off` lo desactiva.
 */
export function startOutboxWorker(): void {
  if (process.env.OUTBOX_WORKER === 'off' || g.__pilatesOutbox) return
  let running = false
  const tick = async () => {
    if (running) return // la pasada anterior sigue enviando
    running = true
    try {
      const c = await container()
      await processOutbox({
        sql: c.sql,
        clock: c.clock,
        notifier: c.notifier,
        studioName: c.studio.config.name,
        timezone: c.studio.config.timezone,
        onError: (e) => logError('correo: no se pudo enviar un aviso', e),
      })
    } catch (e) {
      logError('bandeja de salida', e)
    } finally {
      running = false
    }
  }
  g.__pilatesOutbox = setInterval(tick, EVERY_MS)
  g.__pilatesOutbox.unref?.()
}
