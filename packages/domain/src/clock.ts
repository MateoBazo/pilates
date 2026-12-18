/**
 * Reloj inyectable. La lógica de negocio nunca llama a `new Date()` directamente
 * (STANDARDS §8): recibe un Clock para poder probar con tiempo controlado.
 */
export interface Clock {
  now(): Date
}

export const systemClock: Clock = {
  now: () => new Date(),
}

/** Reloj de prueba: el tiempo solo avanza cuando el test lo pide. */
export function fixedClock(start: Date | string): Clock & { advance(ms: number): void } {
  let current = new Date(start).getTime()
  return {
    now: () => new Date(current),
    advance(ms: number) {
      current += ms
    },
  }
}
