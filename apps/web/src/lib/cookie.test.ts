import { describe, expect, it } from 'vitest'
import { sessionCookie, sessionCookieName } from './cookie'

const exp = new Date('2026-04-01T00:00:00Z')

describe('cookie de sesión', () => {
  it('en producción: __Host-, Secure, HttpOnly, SameSite=Lax, Path=/ y sin Domain', () => {
    const c = sessionCookie(true, exp)
    expect(c.name.startsWith('__Host-')).toBe(true)
    expect(c.options).toEqual({ httpOnly: true, secure: true, sameSite: 'lax', path: '/', expires: exp })
    expect('domain' in c.options).toBe(false)
  })

  it('en desarrollo (http local) no puede ser Secure ni usar __Host-, pero sigue HttpOnly y Lax', () => {
    const c = sessionCookie(false, exp)
    expect(c.name.startsWith('__Host-')).toBe(false)
    expect(c.options).toMatchObject({ httpOnly: true, secure: false, sameSite: 'lax' })
  })

  it('el nombre es estable', () => {
    expect(sessionCookieName(true)).toBe('__Host-pilates_session')
    expect(sessionCookieName(false)).toBe('pilates_session')
  })
})
