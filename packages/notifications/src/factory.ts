import { consoleNotifier, type Notifier } from './index'
import { type SmtpBranding, smtpConfigFromEnv, smtpNotifier } from './smtp'

/**
 * Elige el notificador según el entorno de la instalación:
 * - con `SMTP_HOST` → SMTP real;
 * - sin él y fuera de producción → consola (solo desarrollo);
 * - sin él y en producción → ERROR al arrancar (mejor que no poder iniciar sesión sin saber por qué).
 */
export function createNotifier(env: Record<string, string | undefined>, branding: SmtpBranding): Notifier {
  if (env.SMTP_HOST) return smtpNotifier(smtpConfigFromEnv(env), branding)
  if (env.NODE_ENV === 'production') {
    throw new Error(
      'Falta la configuración de correo (SMTP_HOST, MAIL_FROM…): sin ella nadie podría iniciar sesión',
    )
  }
  return consoleNotifier()
}
