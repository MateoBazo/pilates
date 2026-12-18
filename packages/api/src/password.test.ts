import { describe, expect, it } from 'vitest'
import { burnPasswordCheck, defaultPasswordCost, hashPassword, verifyPassword } from './password'

// Costo mínimo SOLO para que los tests sean rápidos; el valor real está en `defaultPasswordCost`.
const fast = { N: 2 ** 4, r: 8, p: 1 }

describe('hashPassword / verifyPassword', () => {
  it('acepta la contraseña correcta y rechaza cualquier otra', async () => {
    const h = await hashPassword('correcto caballo bateria', fast)
    expect(await verifyPassword('correcto caballo bateria', h)).toBe(true)
    for (const bad of [
      '',
      'correcto caballo bateri',
      'Correcto caballo bateria',
      'correcto caballo bateria ',
      'x'.repeat(500),
    ]) {
      expect(await verifyPassword(bad, h)).toBe(false)
    }
  })

  it('el hash no contiene la contraseña y es distinto cada vez (sal aleatoria)', async () => {
    const a = await hashPassword('misma contraseña', fast)
    const b = await hashPassword('misma contraseña', fast)
    expect(a).not.toBe(b)
    expect(a).not.toContain('misma')
    expect(await verifyPassword('misma contraseña', a)).toBe(true)
    expect(await verifyPassword('misma contraseña', b)).toBe(true)
  })

  it('guarda sus parámetros: una contraseña vieja sigue valiendo si el costo por defecto sube', async () => {
    const old = await hashPassword('guardada hace meses', { N: 2 ** 5, r: 8, p: 1 })
    expect(old.startsWith('scrypt$32$8$1$')).toBe(true)
    expect(await verifyPassword('guardada hace meses', old)).toBe(true)
  })

  it('el costo por defecto es el recomendado (N=2^15, r=8, p=1)', () => {
    expect(defaultPasswordCost).toEqual({ N: 32768, r: 8, p: 1 })
  })

  it('NFKC: la "ñ" precompuesta y la combinada son la misma contraseña', async () => {
    const h = await hashPassword('contraseña larga', fast) // ñ precompuesta
    expect(await verifyPassword('contraseña larga', h)).toBe(true) // n + tilde
  })

  it('acepta emojis y espacios', async () => {
    const h = await hashPassword('🧘🏽 clase de las siete 🌿', fast)
    expect(await verifyPassword('🧘🏽 clase de las siete 🌿', h)).toBe(true)
  })

  it.each([
    '',
    'texto cualquiera',
    'scrypt$1$8$1$c2FsdHNhbHRzYWx0$AAAA', // N demasiado chico
    'scrypt$15$8$1$c2FsdHNhbHRzYWx0$AAAA', // N no es potencia de 2
    'scrypt$4294967296$8$1$c2FsdHNhbHRzYWx0$AAAA', // N enorme (DoS)
    'scrypt$16$999$1$c2FsdHNhbHRzYWx0$AAAA',
    'scrypt$16$8$99$c2FsdHNhbHRzYWx0$AAAA',
    'scrypt$16$8$1$$',
    'md5$16$8$1$a$b',
  ])('un hash guardado ilegible o malicioso devuelve false sin lanzar: %j', async (stored) => {
    await expect(verifyPassword('lo que sea', stored)).resolves.toBe(false)
  })

  it('un hash válido pero con la clave truncada no valida', async () => {
    const h = await hashPassword('abcdefghij', fast)
    expect(await verifyPassword('abcdefghij', h.slice(0, -8))).toBe(false)
  })

  it('burnPasswordCheck termina sin error y tarda parecido a una verificación real', async () => {
    const cost = { N: 2 ** 12, r: 8, p: 1 }
    const h = await hashPassword('mide el tiempo', cost)
    const t0 = performance.now()
    await verifyPassword('otra', h)
    const real = performance.now() - t0
    const t1 = performance.now()
    await burnPasswordCheck('otra', cost)
    const dummy = performance.now() - t1
    expect(dummy).toBeGreaterThan(real * 0.4)
    expect(dummy).toBeLessThan(real * 2.5 + 20)
  })
})
