import { describe, expect, it } from 'vitest'
import { InvalidEventPayload, renderEventEmail } from './event-email'

const ctx = { studioName: 'PilatesBO', timezone: 'America/La_Paz', customerName: 'Valeria Quispe' }
// 11:00 UTC = 07:00 en La Paz (UTC−4), martes 10 de marzo de 2026
const STARTS = '2026-03-10T11:00:00.000Z'

describe('renderEventEmail', () => {
  it('reserva confirmada: clase, hora LOCAL del estudio (no UTC) y camilla', () => {
    const m = renderEventEmail(
      'booking_confirmed',
      { title: 'Reformer', startsAt: STARTS, resourceLabel: 'Camilla 3' },
      ctx,
    )
    expect(m.subject).toContain('Reserva confirmada: Reformer')
    expect(m.subject).toContain('07:00')
    expect(m.text).toContain('Hola Valeria Quispe,')
    expect(m.text).toContain('Camilla: Camilla 3')
    expect(m.text).toContain('07:00')
    expect(m.text).not.toContain('11:00')
    expect(m.text).toContain('— PilatesBO')
  })

  it('la hora sale en la zona del estudio, sea cual sea', () => {
    const m = renderEventEmail(
      'booking_confirmed',
      { title: 'X', startsAt: STARTS, resourceLabel: 'C1' },
      { ...ctx, timezone: 'Europe/Madrid' },
    )
    expect(m.text).toContain('12:00') // CET = UTC+1
  })

  it('cancelación: con devolución dice que el crédito volvió; tardía dice que no', () => {
    const base = { title: 'Reformer', startsAt: STARTS, resourceLabel: 'C1' }
    expect(renderEventEmail('booking_cancelled', { ...base, outcome: 'refund' }, ctx).text).toContain(
      'crédito fue devuelto',
    )
    const late = renderEventEmail('booking_cancelled', { ...base, outcome: 'forfeit' }, ctx).text
    expect(late).toContain('no se devuelve')
    expect(late).not.toContain('fue devuelto')
  })

  it('clase cancelada por el estudio: motivo y créditos (singular/plural/ninguno)', () => {
    const p = (n: number) =>
      renderEventEmail(
        'class_cancelled',
        { title: 'Reformer', startsAt: STARTS, reason: 'Lluvia fuerte', creditsRefunded: n },
        ctx,
      ).text
    expect(p(1)).toContain('Motivo: Lluvia fuerte')
    expect(p(1)).toContain('1 crédito,')
    expect(p(2)).toContain('2 créditos')
    expect(p(0)).toContain('No se descontó ningún crédito')
  })

  it('pago: paquete, créditos, monto en Bs y vigencia', () => {
    const m = renderEventEmail(
      'payment_recorded',
      {
        packageName: 'Pack 8 clases',
        credits: 8,
        amountCents: 48000,
        method: 'transfer',
        expiresAt: '2026-05-09T12:00:00.000Z',
      },
      ctx,
    )
    expect(m.subject).toBe('Recibimos tu pago: Pack 8 clases')
    expect(m.text).toContain('Monto: Bs 480 (transferencia)')
    expect(m.text).toContain('Créditos: 8')
    expect(m.text).toContain('2026')
    const dec = renderEventEmail(
      'payment_recorded',
      {
        packageName: 'P',
        credits: 1,
        amountCents: 8050,
        method: 'cash',
        expiresAt: '2026-05-09T12:00:00.000Z',
      },
      ctx,
    )
    expect(dec.text).toContain('Bs 80.5')
  })

  it('el HTML escapa lo que escribe el usuario (nombre, título, motivo)', () => {
    const m = renderEventEmail(
      'class_cancelled',
      {
        title: '<img src=x onerror=alert(1)>',
        startsAt: STARTS,
        reason: '"><script>x</script>',
        creditsRefunded: 1,
      },
      { ...ctx, customerName: '<b>Eve</b>' },
    )
    expect(m.html).not.toContain('<script>')
    expect(m.html).not.toContain('<img')
    expect(m.html).not.toContain('<b>Eve')
    expect(m.html).toContain('&lt;script&gt;')
  })

  it('el asunto nunca lleva saltos de línea (inyección de cabeceras)', () => {
    const m = renderEventEmail(
      'booking_confirmed',
      { title: 'Reformer\r\nBcc: atacante@x.com', startsAt: STARTS, resourceLabel: 'C1' },
      { ...ctx, studioName: 'Mi\nEstudio' },
    )
    expect(m.subject).not.toMatch(/[\r\n]/)
  })

  it.each([
    ['booking_confirmed', { title: 'X', startsAt: 'no-es-fecha', resourceLabel: 'C1' }],
    ['booking_confirmed', { startsAt: STARTS, resourceLabel: 'C1' }],
    ['booking_cancelled', { title: 'X', startsAt: STARTS, resourceLabel: 'C1' }],
    ['class_cancelled', { title: 'X', startsAt: STARTS, reason: 'r', creditsRefunded: 1.5 }],
    [
      'payment_recorded',
      { packageName: 'P', credits: 'ocho', amountCents: 1, method: 'cash', expiresAt: STARTS },
    ],
  ] as const)('payload inválido (%s) lanza InvalidEventPayload', (kind, payload) => {
    expect(() => renderEventEmail(kind, payload as Record<string, unknown>, ctx)).toThrow(InvalidEventPayload)
  })
})
