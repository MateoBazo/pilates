/**
 * Interfaz de notificaciones (STANDARDS §3.2). El dominio no sabe si el aviso sale por email,
 * WhatsApp o consola: el proveedor real se conecta como un adaptador más (decisión C pendiente).
 */
export interface Notifier {
  sendOtp(to: string, code: string): Promise<void>
}

/** SOLO DESARROLLO: imprime el código en la terminal. Se niega a funcionar en producción. */
export function consoleNotifier(): Notifier {
  return {
    async sendOtp(to, code) {
      if (process.env.NODE_ENV === 'production') {
        throw new Error('consoleNotifier no puede usarse en producción: configura un proveedor real de email')
      }
      process.stdout.write(`[DEV] código de acceso para ${to}: ${code}\n`)
    },
  }
}

export interface MemoryNotifier extends Notifier {
  readonly sent: ReadonlyArray<{ to: string; code: string }>
  /** Último código enviado a ese email (para tests). */
  lastCodeFor(to: string): string | undefined
}

/** Para tests: guarda lo enviado en memoria. */
export function memoryNotifier(): MemoryNotifier {
  const sent: Array<{ to: string; code: string }> = []
  return {
    sent,
    async sendOtp(to, code) {
      sent.push({ to, code })
    },
    lastCodeFor(to) {
      return [...sent].reverse().find((m) => m.to === to)?.code
    },
  }
}

export * from './factory'
export * from './otp-email'
export * from './smtp'
