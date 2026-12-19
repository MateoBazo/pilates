import { describe, expect, it } from 'vitest'
import { bookingUrl, parseBookingState } from './booking-url'

const ID = '123e4567-e89b-42d3-a456-426614174000'
const ID2 = '223e4567-e89b-42d3-a456-426614174000'

describe('bookingUrl', () => {
  it('lleva a la portada, al asistente, con solo lo que hay', () => {
    expect(bookingUrl({})).toBe('/#reservar')
    expect(bookingUrl({ clase: ID })).toBe(`/?clase=${ID}#reservar`)
    expect(bookingUrl({ dia: '2026-12-21', clase: ID, camilla: ID2 })).toBe(
      `/?dia=2026-12-21&clase=${ID}&camilla=${ID2}#reservar`,
    )
    expect(bookingUrl({ clase: ID, e: 'SEAT_TAKEN' })).toBe(`/?clase=${ID}&e=SEAT_TAKEN#reservar`)
  })
  it('nunca sale de la portada', () => {
    expect(bookingUrl({ clase: '//evil.com' }).startsWith('/?')).toBe(true)
    expect(bookingUrl({ clase: '//evil.com' })).toContain('%2F%2Fevil.com')
  })
})

describe('parseBookingState', () => {
  it('acepta valores con la forma esperada', () => {
    expect(
      parseBookingState({ dia: '2026-12-21', clase: ID, camilla: ID2, reservada: ID, e: 'SEAT_TAKEN' }),
    ).toEqual({
      dia: '2026-12-21',
      clase: ID,
      camilla: ID2,
      reservada: ID,
      e: 'SEAT_TAKEN',
    })
  })
  it('descarta lo que no tiene la forma esperada', () => {
    expect(
      parseBookingState({
        dia: '21/12',
        clase: 'abc',
        camilla: `${ID}x`,
        reservada: '<script>',
        e: 'no es código',
      }),
    ).toEqual({ dia: undefined, clase: undefined, camilla: undefined, reservada: undefined, e: undefined })
  })
  it('descarta repetidos (arreglos) y ausentes', () => {
    expect(parseBookingState({ clase: [ID, ID2] }).clase).toBeUndefined()
    expect(parseBookingState({}).clase).toBeUndefined()
  })
})
