import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { DomainError } from '../errors'
import {
  type BookingEvent,
  type BookingStatus,
  bookingStatuses,
  canTransition,
  occupiesSeat,
  seatOccupyingStatuses,
  transition,
} from './status'

const events: BookingEvent[] = ['confirm', 'attend', 'mark_no_show', 'cancel', 'expire']

// Tabla ESCRITA A MANO e independiente de la implementación: cualquier otra combinación es inválida.
const valid: Array<[BookingStatus, BookingEvent, BookingStatus]> = [
  ['held', 'confirm', 'confirmed'],
  ['held', 'cancel', 'cancelled'],
  ['held', 'expire', 'expired'],
  ['confirmed', 'attend', 'attended'],
  ['confirmed', 'mark_no_show', 'no_show'],
  ['confirmed', 'cancel', 'cancelled'],
  ['attended', 'mark_no_show', 'no_show'],
  ['no_show', 'attend', 'attended'],
]

describe('máquina de estados de la reserva', () => {
  it.each(valid)('%s + %s → %s', (from, event, to) => {
    expect(canTransition(from, event)).toBe(true)
    expect(transition(from, event)).toBe(to)
  })

  it('TODA otra combinación estado×evento es inválida y lanza BOOKING_INVALID_TRANSITION', () => {
    for (const from of bookingStatuses) {
      for (const event of events) {
        if (valid.some(([f, e]) => f === from && e === event)) continue
        expect(canTransition(from, event)).toBe(false)
        try {
          transition(from, event)
          expect.unreachable(`${from}+${event} debía fallar`)
        } catch (e) {
          expect(e).toBeInstanceOf(DomainError)
          expect((e as DomainError).code).toBe('BOOKING_INVALID_TRANSITION')
        }
      }
    }
  })

  it('cancelled y expired no tienen salida; attended/no_show solo se corrigen entre sí', () => {
    for (const s of ['cancelled', 'expired'] as const) {
      for (const e of events) expect(canTransition(s, e)).toBe(false)
    }
    for (const e of events) {
      expect(canTransition('attended', e)).toBe(e === 'mark_no_show')
      expect(canTransition('no_show', e)).toBe(e === 'attend')
    }
  })

  it('solo ocupan camilla held, confirmed, attended y no_show', () => {
    expect([...seatOccupyingStatuses].sort()).toEqual(['attended', 'confirmed', 'held', 'no_show'])
    expect(occupiesSeat('confirmed')).toBe(true)
    expect(occupiesSeat('cancelled')).toBe(false)
    expect(occupiesSeat('expired')).toBe(false)
  })

  it('propiedad: cualquier secuencia de eventos termina siempre en un estado válido y los finales son absorbentes', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...events), { maxLength: 30 }), (seq) => {
        let s: BookingStatus = 'held'
        let finalReached = false
        for (const ev of seq) {
          if (canTransition(s, ev)) {
            expect(finalReached).toBe(false)
            s = transition(s, ev)
            if (['cancelled', 'expired'].includes(s)) finalReached = true
          }
        }
        expect(bookingStatuses).toContain(s)
      }),
    )
  })
})
