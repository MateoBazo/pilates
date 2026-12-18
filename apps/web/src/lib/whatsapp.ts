/**
 * Enlace «click to chat» de WhatsApp (wa.me): abre el chat del estudio con el mensaje YA escrito; la persona
 * solo toca «enviar». No hay API, ni cuenta de empresa, ni servicio de terceros: el aviso sale de su propio
 * WhatsApp. El número es el de la configuración del estudio (confiable); el texto se codifica por completo.
 */
const MAX_TEXT = 1000

/** "+591 7123-4567" → "59171234567" (wa.me exige solo dígitos). Lanza si no parece un número de teléfono. */
export function whatsappDigits(number: string): string {
  const digits = number.replace(/[\s()+-]/g, '')
  if (!/^\d{8,15}$/.test(digits))
    throw new Error('Número de WhatsApp inválido en la configuración del estudio')
  return digits
}

export function whatsappLink(number: string, text: string): string {
  return `https://wa.me/${whatsappDigits(number)}?text=${encodeURIComponent(text.slice(0, MAX_TEXT))}`
}

export interface ReservationMessage {
  studioName: string
  /** Nombre de quien reservó, para que recepción lo identifique. */
  fullName: string
  title: string
  /** Día y hora ya formateados en la zona del estudio, p. ej. «mar 10 mar · 07:00». */
  when: string
  resourceLabel: string
}

/** Texto que la persona le manda al estudio para confirmar su reserva. */
export function reservationMessage(r: ReservationMessage): string {
  return [
    `Hola ${r.studioName}, soy ${r.fullName}.`,
    `Confirmo mi reserva: ${r.title}, ${r.when}, ${r.resourceLabel}.`,
    '¡Gracias!',
  ].join('\n')
}
