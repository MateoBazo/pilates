/**
 * Estado del asistente de reserva de la portada, guardado en la URL (`/?dia=…&clase=…&camilla=…#reservar`).
 * Así cada paso es una entrada del historial: «atrás» vuelve al paso anterior y el enlace se puede compartir.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DAY = /^\d{4}-\d{2}-\d{2}$/

export interface BookingState {
  dia?: string | undefined
  clase?: string | undefined
  camilla?: string | undefined
  reservada?: string | undefined
  e?: string | undefined
}

export const BOOKING_ANCHOR = 'reservar'

export function bookingUrl(s: BookingState): string {
  const p = new URLSearchParams()
  for (const k of ['dia', 'clase', 'camilla', 'reservada', 'e'] as const) {
    const v = s[k]
    if (v) p.set(k, v)
  }
  const qs = p.toString()
  return `/${qs ? `?${qs}` : ''}#${BOOKING_ANCHOR}`
}

/** Lo que llega por la URL no es de fiar: solo se conservan valores con la forma esperada. */
export function parseBookingState(raw: Record<string, string | string[] | undefined>): BookingState {
  const one = (k: string) => {
    const v = raw[k]
    return typeof v === 'string' ? v : undefined
  }
  const id = (k: string) => {
    const v = one(k)
    return v && UUID.test(v) ? v : undefined
  }
  const dia = one('dia')
  const e = one('e')
  return {
    dia: dia && DAY.test(dia) ? dia : undefined,
    clase: id('clase'),
    camilla: id('camilla'),
    reservada: id('reservada'),
    e: e && /^[A-Z_]{3,60}$/.test(e) ? e : undefined,
  }
}
