import type { RenderedEmail } from './otp-email'

/** Hechos del estudio que avisan al cliente. Los datos viajan en la bandeja de salida (outbox_event.payload). */
export type EventKind = 'booking_confirmed' | 'booking_cancelled' | 'class_cancelled' | 'payment_recorded'

export interface EventContext {
  studioName: string
  /** Zona horaria del estudio: las fechas del aviso se muestran en SU hora, no en UTC ni en la del servidor. */
  timezone: string
  customerName: string
}

/** Un payload que no tiene la forma esperada nunca se reintenta: reintentar no lo arregla. */
export class InvalidEventPayload extends Error {
  constructor(kind: string, field: string) {
    super(`Payload inválido para ${kind}: ${field}`)
    this.name = 'InvalidEventPayload'
  }
}

const escapeHtml = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
/** Los textos que van al asunto no pueden traer saltos de línea (inyección de cabeceras). */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim()

type Payload = Record<string, unknown>
const str = (kind: string, p: Payload, k: string): string => {
  const v = p[k]
  if (typeof v !== 'string' || v.length === 0) throw new InvalidEventPayload(kind, k)
  return v
}
const int = (kind: string, p: Payload, k: string): number => {
  const v = p[k]
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new InvalidEventPayload(kind, k)
  return v
}
const date = (kind: string, p: Payload, k: string): Date => {
  const d = new Date(str(kind, p, k))
  if (Number.isNaN(d.getTime())) throw new InvalidEventPayload(kind, k)
  return d
}

const fmtDateTime = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('es-BO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: tz,
  }).format(d)
const fmtDay = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('es-BO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: tz }).format(d)
const bob = (cents: number) => {
  const v = cents / 100
  return `Bs ${Number.isInteger(v) ? v : v.toFixed(2)}`
}
const METHOD: Record<string, string> = { cash: 'efectivo', transfer: 'transferencia', qr: 'QR' }

interface Parts {
  subject: string
  lines: string[]
}

function parts(kind: EventKind, p: Payload, ctx: EventContext): Parts {
  const tz = ctx.timezone
  switch (kind) {
    case 'booking_confirmed': {
      const when = fmtDateTime(date(kind, p, 'startsAt'), tz)
      const title = str(kind, p, 'title')
      return {
        subject: `Reserva confirmada: ${oneLine(title)}, ${when}`,
        lines: [
          `Tu reserva está confirmada.`,
          `Clase: ${title}`,
          `Cuándo: ${when}`,
          `Camilla: ${str(kind, p, 'resourceLabel')}`,
          `Puedes ver o cancelar tu reserva desde «Mis reservas». Si cancelas con poca anticipación, el crédito no se devuelve.`,
        ],
      }
    }
    case 'booking_cancelled': {
      const when = fmtDateTime(date(kind, p, 'startsAt'), tz)
      const title = str(kind, p, 'title')
      const refund = str(kind, p, 'outcome') === 'refund'
      return {
        subject: `Reserva cancelada: ${oneLine(title)}, ${when}`,
        lines: [
          `Cancelamos tu reserva.`,
          `Clase: ${title}`,
          `Cuándo: ${when}`,
          refund
            ? 'Tu crédito fue devuelto y ya puedes usarlo en otra clase.'
            : 'Como la cancelación fue cerca de la hora de la clase, el crédito no se devuelve.',
        ],
      }
    }
    case 'class_cancelled': {
      const when = fmtDateTime(date(kind, p, 'startsAt'), tz)
      const title = str(kind, p, 'title')
      const credits = int(kind, p, 'creditsRefunded')
      return {
        subject: `Clase cancelada por el estudio: ${oneLine(title)}, ${when}`,
        lines: [
          `Lamentamos avisarte que ${ctx.studioName} canceló una clase en la que tenías reserva.`,
          `Clase: ${title}`,
          `Cuándo: ${when}`,
          `Motivo: ${str(kind, p, 'reason')}`,
          credits > 0
            ? `Te devolvimos ${credits} ${credits === 1 ? 'crédito' : 'créditos'}, sin importar la anticipación.`
            : 'No se descontó ningún crédito.',
        ],
      }
    }
    case 'payment_recorded': {
      const credits = int(kind, p, 'credits')
      const pkg = str(kind, p, 'packageName')
      return {
        subject: `Recibimos tu pago: ${oneLine(pkg)}`,
        lines: [
          `Registramos tu pago y acreditamos tus créditos.`,
          `Paquete: ${pkg}`,
          `Créditos: ${credits}`,
          `Monto: ${bob(int(kind, p, 'amountCents'))} (${METHOD[str(kind, p, 'method')] ?? 'otro'})`,
          `Vigentes hasta: ${fmtDay(date(kind, p, 'expiresAt'), tz)}`,
        ],
      }
    }
  }
}

/** Arma el correo de un aviso. Texto plano y HTML mínimo, sin enlaces ni imágenes remotas (nada que suplantar). */
export function renderEventEmail(kind: EventKind, payload: Payload, ctx: EventContext): RenderedEmail {
  const { subject, lines } = parts(kind, payload, ctx)
  const greeting = `Hola ${oneLine(ctx.customerName)},`
  const signature = `— ${oneLine(ctx.studioName)}`
  const text = [greeting, '', ...lines, '', signature].join('\n')
  const html = `<!doctype html>
<html lang="es"><body style="font-family:system-ui,sans-serif;color:#1a1a1a;max-width:480px;margin:0 auto;padding:24px">
<p>${escapeHtml(greeting)}</p>
${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('\n')}
<p style="color:#666;font-size:14px">${escapeHtml(signature)}</p>
</body></html>`
  return { subject: oneLine(subject), text, html }
}
