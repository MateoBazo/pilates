import type { ConnectionOptions } from 'node:tls'
import { createTransport, type Transporter } from 'nodemailer'
import type { Notifier } from './index'
import { renderOtpEmail } from './otp-email'

/**
 * Cifrado de la conexión SMTP:
 * - `tls`: TLS implícito (puerto 465 típico).
 * - `starttls`: arranca en claro y EXIGE subir a TLS antes de autenticar (puerto 587 típico).
 * - `none`: sin cifrado. SOLO desarrollo local (p. ej. Mailpit); prohibido en producción.
 */
export type SmtpSecurity = 'tls' | 'starttls' | 'none'

export interface SmtpConfig {
  host: string
  port: number
  security: SmtpSecurity
  user?: string
  pass?: string
  /** Remitente, p. ej. `PilatesBO <reservas@pilatesbo.bo>`. */
  from: string
  /** Opciones TLS avanzadas (certificados propios). No usar `rejectUnauthorized: false` en producción. */
  tls?: ConnectionOptions
}

export interface SmtpBranding {
  studioName: string
  otpTtlMinutes: number
}

export class SmtpConfigError extends Error {
  constructor(message: string) {
    super(`Configuración SMTP inválida: ${message}`)
    this.name = 'SmtpConfigError'
  }
}

/** Valida y normaliza la configuración. Falla pronto, con un mensaje que dice qué variable arreglar. */
export function smtpConfigFromEnv(env: Record<string, string | undefined>): SmtpConfig {
  const host = env.SMTP_HOST?.trim()
  const from = env.MAIL_FROM?.trim()
  if (!host) throw new SmtpConfigError('falta SMTP_HOST')
  if (!from) throw new SmtpConfigError('falta MAIL_FROM (p. ej. "PilatesBO <reservas@pilatesbo.bo>")')
  if (/[\r\n]/.test(from) || /[\r\n]/.test(host))
    throw new SmtpConfigError('SMTP_HOST/MAIL_FROM no pueden tener saltos de línea')

  const port = Number(env.SMTP_PORT ?? '587')
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new SmtpConfigError('SMTP_PORT debe ser un puerto válido')

  const security = (env.SMTP_SECURITY ?? (port === 465 ? 'tls' : 'starttls')) as SmtpSecurity
  if (!['tls', 'starttls', 'none'].includes(security))
    throw new SmtpConfigError('SMTP_SECURITY debe ser tls, starttls o none')
  if (security === 'none' && env.NODE_ENV === 'production') {
    throw new SmtpConfigError(
      'SMTP_SECURITY=none no está permitido en producción: el código viajaría sin cifrar',
    )
  }

  const user = env.SMTP_USER?.trim() || undefined
  const pass = env.SMTP_PASS || undefined
  if ((user === undefined) !== (pass === undefined))
    throw new SmtpConfigError('SMTP_USER y SMTP_PASS van juntos')
  if (user && security === 'none')
    throw new SmtpConfigError('no se envían credenciales por una conexión sin cifrar')

  return { host, port, security, from, ...(user && pass ? { user, pass } : {}) }
}

const simpleEmail = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/

/** Notificador por SMTP propio (decisión C): sin proveedores de terceros de identidad ni de envío. */
export function smtpNotifier(config: SmtpConfig, branding: SmtpBranding, transport?: Transporter): Notifier {
  const transporter =
    transport ??
    createTransport({
      host: config.host,
      port: config.port,
      secure: config.security === 'tls',
      requireTLS: config.security === 'starttls',
      ignoreTLS: config.security === 'none',
      ...(config.user && config.pass ? { auth: { user: config.user, pass: config.pass } } : {}),
      ...(config.tls ? { tls: config.tls } : {}),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    })

  return {
    async sendOtp(to, code, context) {
      // Defensa en profundidad contra inyección de cabeceras: un destinatario es UNA dirección, sin saltos de línea.
      if (!simpleEmail.test(to)) throw new Error('Destinatario inválido')
      const { subject, text, html } = renderOtpEmail({
        studioName: branding.studioName,
        ttlMinutes: branding.otpTtlMinutes,
        code,
        purpose: context?.purpose ?? 'reset',
        fullName: context?.fullName,
      })
      await transporter.sendMail({ from: config.from, to, subject, text, html })
    },
    async sendEmail(to, email) {
      if (!simpleEmail.test(to)) throw new Error('Destinatario inválido')
      if (/[\r\n]/.test(email.subject)) throw new Error('Asunto inválido')
      await transporter.sendMail({
        from: config.from,
        to,
        subject: email.subject,
        text: email.text,
        html: email.html,
      })
    },
  }
}
