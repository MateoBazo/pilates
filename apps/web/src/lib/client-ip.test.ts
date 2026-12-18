import { describe, expect, it } from 'vitest'
import { clientIpFrom } from './client-ip'

const h = (o: Record<string, string>) => ({ get: (n: string) => o[n.toLowerCase()] ?? null })

describe('clientIpFrom', () => {
  it('sin proxy de confianza IGNORA las cabeceras (las puede escribir cualquiera)', () => {
    expect(clientIpFrom(h({ 'x-forwarded-for': '1.2.3.4' }), false)).toBeUndefined()
    expect(clientIpFrom(h({ 'x-real-ip': '1.2.3.4' }), false)).toBeUndefined()
  })

  it('con proxy de confianza toma la entrada de la DERECHA (la que agregó nuestro proxy)', () => {
    expect(clientIpFrom(h({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9' }), true)).toBe('203.0.113.9')
    expect(clientIpFrom(h({ 'x-forwarded-for': '203.0.113.9' }), true)).toBe('203.0.113.9')
  })

  it('un cliente que inventa IPs a la izquierda no puede cambiar la que se mide', () => {
    const a = clientIpFrom(h({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2, 203.0.113.9' }), true)
    const b = clientIpFrom(h({ 'x-forwarded-for': '9.9.9.9, 203.0.113.9' }), true)
    expect(a).toBe(b)
  })

  it('acepta IPv6 y usa x-real-ip si no hay x-forwarded-for', () => {
    expect(clientIpFrom(h({ 'x-forwarded-for': '2001:db8::1' }), true)).toBe('2001:db8::1')
    expect(clientIpFrom(h({ 'x-real-ip': '198.51.100.4' }), true)).toBe('198.51.100.4')
  })

  it.each(['', 'no-es-ip', '999.1.1.1', 'a'.repeat(100), '1.2.3.4; drop table', ' , '])(
    'descarta el valor basura %j',
    (v) => {
      expect(clientIpFrom(h({ 'x-forwarded-for': v }), true)).toBeUndefined()
    },
  )

  it('sin cabeceras devuelve undefined', () => {
    expect(clientIpFrom(h({}), true)).toBeUndefined()
  })
})
