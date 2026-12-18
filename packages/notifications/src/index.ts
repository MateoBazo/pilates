/**
 * Interfaz de notificaciones (STANDARDS §3.2). El dominio no sabe si el aviso sale por email,
 * WhatsApp o consola: el proveedor real se conecta como un adaptador más (decisión C pendiente).
 */
import type { RenderedEmail } from './otp-email'

/** `register`: verificar el correo al crear la cuenta. `reset`: crear o restablecer la contraseña. */
export type OtpPurpose = 'register' | 'reset'

export interface OtpContext {
  purpose: OtpPurpose
  /** Para `register`: el nombre con el que alguien está creando la cuenta (el dueño del correo debe poder reconocerlo). */
  fullName?: string
}

export interface Notifier {
  sendOtp(to: string, code: string, context?: OtpContext): Promise<void>
  /** Envía un correo ya armado (avisos de reserva, cancelación, pago…). */
  sendEmail(to: string, email: RenderedEmail): Promise<void>
}

/** SOLO DESARROLLO: imprime el código en la terminal. Se niega a funcionar en producción. */
export function consoleNotifier(): Notifier {
  return {
    async sendOtp(to, code, context) {
      if (process.env.NODE_ENV === 'production') {
        throw new Error('consoleNotifier no puede usarse en producción: configura un proveedor real de email')
      }
      process.stdout.write(`[DEV] código (${context?.purpose ?? 'reset'}) para ${to}: ${code}\n`)
    },
    async sendEmail(to, email) {
      if (process.env.NODE_ENV === 'production') {
        throw new Error('consoleNotifier no puede usarse en producción: configura un proveedor real de email')
      }
      process.stdout.write(`[DEV] correo para ${to}: ${email.subject}\n`)
    },
  }
}

export interface MemoryNotifier extends Notifier {
  readonly sent: ReadonlyArray<{ to: string; code: string; context: OtpContext }>
  /** Correos genéricos enviados (avisos). */
  readonly emails: Array<{ to: string; email: RenderedEmail }>
  /** Último código enviado a ese email (para tests). */
  lastCodeFor(to: string): string | undefined
}

/** Para tests: guarda lo enviado en memoria. */
export function memoryNotifier(): MemoryNotifier {
  const sent: Array<{ to: string; code: string; context: OtpContext }> = []
  const emails: Array<{ to: string; email: RenderedEmail }> = []
  return {
    sent,
    emails,
    async sendEmail(to, email) {
      emails.push({ to, email })
    },
    async sendOtp(to, code, context = { purpose: 'reset' }) {
      sent.push({ to, code, context })
    },
    lastCodeFor(to) {
      return [...sent].reverse().find((m) => m.to === to)?.code
    },
  }
}

export * from './event-email'
export * from './factory'
export * from './otp-email'
export * from './smtp'
