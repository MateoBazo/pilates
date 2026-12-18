import { connect } from '@pilates/db'

try {
  process.loadEnvFile(new URL('../.env.local', import.meta.url).pathname)
} catch {
  /* se usan las variables del entorno */
}

/**
 * Al terminar, las clases que crearon los tests se marcan como canceladas: así no se acumulan en la grilla
 * de la web local (cada corrida deja decenas). Solo toca las de título «Reformer E2E» y solo en la base local.
 */
export default async function globalTeardown(): Promise<void> {
  const url = process.env.DATABASE_URL
  if (!url?.includes('localhost')) return
  const sql = connect(url, 1)
  try {
    await sql`update class_session set status = 'cancelled', cancelled_at = now(), cancel_reason = 'limpieza de pruebas'
              where title = 'Reformer E2E' and status = 'scheduled'`
  } finally {
    await sql.end()
  }
}
