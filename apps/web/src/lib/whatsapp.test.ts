import { describe, expect, it } from 'vitest'
import { reservationMessage, whatsappDigits, whatsappLink } from './whatsapp'

describe('whatsappDigits', () => {
  it.each([
    ['+591 71234567', '59171234567'],
    ['59171234567', '59171234567'],
    ['+591 (7) 123-4567', '59171234567'],
    ['71234567', '71234567'],
  ])('%s → %s', (input, out) => expect(whatsappDigits(input)).toBe(out))

  it.each([
    ['abc'],
    [''],
    ['123'],
    ['+591 7123 4567 8901 2345'],
    ['59171234567; drop'],
    ['https://evil.com'],
  ])('rechaza %j', (bad) => expect(() => whatsappDigits(bad)).toThrow())
})

describe('whatsappLink', () => {
  it('arma https://wa.me/<dígitos>?text=<texto codificado>', () => {
    const url = whatsappLink('+591 71234567', 'Hola & chau? sí=1\nlínea 2')
    expect(url.startsWith('https://wa.me/59171234567?text=')).toBe(true)
    const text = new URL(url).searchParams.get('text')
    expect(text).toBe('Hola & chau? sí=1\nlínea 2')
  })

  it('un texto malicioso no puede salirse del parámetro ni agregar otros', () => {
    const evil = '&phone=59100000000#x?y=z'
    const url = new URL(whatsappLink('+59171234567', evil))
    expect(url.host).toBe('wa.me')
    expect(url.pathname).toBe('/59171234567')
    expect([...url.searchParams.keys()]).toEqual(['text'])
    expect(url.searchParams.get('text')).toBe(evil)
  })

  it('recorta mensajes larguísimos', () => {
    const text = new URL(whatsappLink('+59171234567', 'x'.repeat(5000))).searchParams.get('text')
    expect(text).toHaveLength(1000)
  })
})

describe('reservationMessage', () => {
  it('incluye quién es, la clase, cuándo y la camilla', () => {
    const m = reservationMessage({
      studioName: 'PilatesBO',
      fullName: 'Valeria Quispe',
      title: 'Reformer',
      when: 'mar 10 mar · 07:00',
      resourceLabel: 'Camilla 3',
    })
    expect(m).toContain('soy Valeria Quispe')
    expect(m).toContain('Reformer, mar 10 mar · 07:00, Camilla 3')
    expect(m).toContain('PilatesBO')
  })
})
