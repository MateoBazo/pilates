import { connect } from '@pilates/db'

try {
  process.loadEnvFile(new URL('../.env.local', import.meta.url).pathname)
} catch {
  /* se usan las variables del entorno */
}

/**
 * Cliente nuevo y verificado, con créditos, creado directo en la base LOCAL. Cada test usa el suyo:
 * así no chocan entre sí ni con los límites de intentos por correo (que son parte de la seguridad).
 */
export async function createCustomer(opts: {
  credits: number
  name?: string
}): Promise<{ email: string; name: string }> {
  const url = process.env.DATABASE_URL
  if (!url?.includes('localhost'))
    throw new Error('Los E2E solo corren contra la base local (DATABASE_URL con localhost)')
  const sql = connect(url, 1)
  const email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@e2e.local`
  const name = opts.name ?? 'Cliente E2E'
  const customerId = crypto.randomUUID()
  const now = new Date()
  try {
    await sql.begin(async (tx) => {
      await tx`insert into customer (id, email, full_name, phone, consent_at) values (${customerId}, ${email}, ${name}, '70000000', ${now})`
      await tx`insert into app_user (id, email, full_name, role, customer_id, email_verified_at) values (${crypto.randomUUID()}, ${email}, ${name}, 'customer', ${customerId}, ${now})`
      if (opts.credits > 0) {
        await tx`insert into credit_ledger (id, customer_id, lot_id, kind, credits, expires_at, occurred_at)
                 values (${crypto.randomUUID()}, ${customerId}, ${crypto.randomUUID()}, 'purchase', ${opts.credits}, ${new Date(now.getTime() + 30 * 86_400_000)}, ${now})`
      }
    })
  } finally {
    await sql.end()
  }
  return { email, name }
}

/** Usuario del equipo nuevo y activo (owner por defecto), por la misma razón: un correo propio por test. */
export async function createStaff(
  role: 'owner' | 'admin' | 'coach' | 'front_desk' = 'owner',
): Promise<{ email: string }> {
  const url = process.env.DATABASE_URL
  if (!url?.includes('localhost'))
    throw new Error('Los E2E solo corren contra la base local (DATABASE_URL con localhost)')
  const sql = connect(url, 1)
  const email = `staff-${Date.now()}-${Math.floor(Math.random() * 1e6)}@e2e.local`
  try {
    await sql`insert into app_user (id, email, full_name, role, email_verified_at) values (${crypto.randomUUID()}, ${email}, 'Equipo E2E', ${role}, now())`
  } finally {
    await sql.end()
  }
  return { email }
}

/** Clase propia del test, vacía y a ~3 días (así cancelar siempre devuelve el crédito). Devuelve su id. */
export async function createClass(): Promise<string> {
  const url = process.env.DATABASE_URL
  if (!url?.includes('localhost'))
    throw new Error('Los E2E solo corren contra la base local (DATABASE_URL con localhost)')
  const sql = connect(url, 1)
  const id = crypto.randomUUID()
  const start = new Date(Date.now() + 3 * 86_400_000 + Math.floor(Math.random() * 600) * 60_000)
  try {
    await sql`insert into class_session (id, title, class_type_id, starts_at, ends_at)
              values (${id}, 'Reformer E2E', 'reformer', ${start}, ${new Date(start.getTime() + 50 * 60_000)})`
  } finally {
    await sql.end()
  }
  return id
}
