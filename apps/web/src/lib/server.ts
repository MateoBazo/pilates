import { type AuthDeps, authenticate } from '@pilates/api'
import { connect, type Sql } from '@pilates/db'
import { type Actor, type Clock, systemClock } from '@pilates/domain'
import { createNotifier, type Notifier } from '@pilates/notifications'
import content from '@studio/content.es.json'
import config from '@studio/studio.config'
import { cookies, headers } from 'next/headers'
import { cache } from 'react'
import { clientIpFrom } from './client-ip'
import { sessionCookieName } from './cookie'
import { logError } from './log'

/**
 * Contenedor de la instalación (un estudio por proceso). Se crea una vez y se reutiliza: abre un solo pool
 * de conexiones aunque Next recargue módulos en desarrollo.
 */
export interface Container {
  sql: Sql
  clock: Clock
  /** Configuración y textos del estudio de ESTA instalación (importados en build con el alias @studio). */
  studio: { config: typeof config; content: typeof content }
  auth: AuthDeps
  notifier: Notifier
  production: boolean
  trustProxy: boolean
}

const g = globalThis as unknown as { __pilatesContainer?: Promise<Container> }

function required(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`Falta la variable de entorno ${name}`)
  return v
}

async function build(): Promise<Container> {
  const production = process.env.NODE_ENV === 'production'
  const secret = required('AUTH_SECRET')
  if (production && secret.startsWith('local-only'))
    throw new Error('AUTH_SECRET de desarrollo en producción')
  const studio = { config, content }
  const sql = connect(required('DATABASE_URL'), 10)
  const notifier = createNotifier(process.env, { studioName: studio.config.name, otpTtlMinutes: 10 })
  const auth: AuthDeps = {
    sql,
    clock: systemClock,
    notifier,
    secret,
    // El usuario no ve el fallo de envío (no revela qué correos existen); el operador sí, en el log.
    onNotifyError: (e) => logError('correo: no se pudo enviar el código', e),
  }
  return {
    sql,
    clock: systemClock,
    studio,
    auth,
    notifier,
    production,
    trustProxy: process.env.TRUST_PROXY === 'true',
  }
}

export function container(): Promise<Container> {
  g.__pilatesContainer ??= build()
  return g.__pilatesContainer
}

/** Quién está navegando (null si es anónimo). Una sola consulta por petición aunque se llame varias veces. */
export const currentActor = cache(async (): Promise<Actor | null> => {
  const c = await container()
  const token = (await cookies()).get(sessionCookieName(c.production))?.value
  return token ? authenticate(c.auth, token) : null
})

export async function requestClientIp(): Promise<string | undefined> {
  const c = await container()
  return clientIpFrom(await headers(), c.trustProxy)
}
