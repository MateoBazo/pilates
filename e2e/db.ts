import { hashPassword } from '@pilates/api'
import { connect } from '@pilates/db'

try {
  process.loadEnvFile(new URL('../.env.local', import.meta.url).pathname)
} catch {
  /* se usan las variables del entorno */
}

export const E2E_PASSWORD = 'clave de prueba e2e 2026'

/**
 * Cliente nuevo y verificado, con créditos, creado directo en la base LOCAL. Cada test usa el suyo:
 * así no chocan entre sí ni con los límites de intentos por correo (que son parte de la seguridad).
 */
export async function createCustomer(opts: {
  credits: number
  name?: string
}): Promise<{ email: string; name: string; password: string }> {
  const url = process.env.DATABASE_URL
  if (!url?.includes('localhost'))
    throw new Error('Los E2E solo corren contra la base local (DATABASE_URL con localhost)')
  const sql = connect(url, 1)
  const email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@e2e.local`
  const name = opts.name ?? 'Cliente E2E'
  const customerId = crypto.randomUUID()
  const now = new Date()
  const passwordHash = await hashPassword(E2E_PASSWORD)
  try {
    await sql.begin(async (tx) => {
      await tx`insert into customer (id, email, full_name, phone, consent_at) values (${customerId}, ${email}, ${name}, '70000000', ${now})`
      await tx`insert into app_user (id, email, full_name, role, customer_id, email_verified_at, password_hash) values (${crypto.randomUUID()}, ${email}, ${name}, 'customer', ${customerId}, ${now}, ${passwordHash})`
      if (opts.credits > 0) {
        await tx`insert into credit_ledger (id, customer_id, lot_id, kind, credits, expires_at, occurred_at)
                 values (${crypto.randomUUID()}, ${customerId}, ${crypto.randomUUID()}, 'purchase', ${opts.credits}, ${new Date(now.getTime() + 30 * 86_400_000)}, ${now})`
      }
    })
  } finally {
    await sql.end()
  }
  return { email, name, password: E2E_PASSWORD }
}

/** Usuario del equipo nuevo y activo (owner por defecto), por la misma razón: un correo propio por test. */
export async function createStaff(
  role: 'owner' | 'admin' | 'coach' | 'front_desk' = 'owner',
  opts: { withPassword?: boolean } = {},
): Promise<{ email: string; password: string }> {
  const url = process.env.DATABASE_URL
  if (!url?.includes('localhost'))
    throw new Error('Los E2E solo corren contra la base local (DATABASE_URL con localhost)')
  const sql = connect(url, 1)
  const email = `staff-${Date.now()}-${Math.floor(Math.random() * 1e6)}@e2e.local`
  // Sin contraseña = cuenta recién creada por el estudio: debe definirla con el código del correo.
  const passwordHash = opts.withPassword === false ? null : await hashPassword(E2E_PASSWORD)
  try {
    await sql`insert into app_user (id, email, full_name, role, email_verified_at, password_hash)
              values (${crypto.randomUUID()}, ${email}, 'Equipo E2E', ${role}, ${passwordHash ? new Date() : null}, ${passwordHash})`
  } finally {
    await sql.end()
  }
  return { email, password: E2E_PASSWORD }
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

/** Clase que ya empezó, con una reserva confirmada del cliente indicado (para probar la asistencia). */
export async function createStartedClassWithBooking(customerEmail: string): Promise<string> {
  const url = process.env.DATABASE_URL
  if (!url?.includes('localhost'))
    throw new Error('Los E2E solo corren contra la base local (DATABASE_URL con localhost)')
  const sql = connect(url, 1)
  const id = crypto.randomUUID()
  const start = new Date(Date.now() - 10 * 60_000)
  try {
    await sql.begin(async (tx) => {
      await tx`insert into class_session (id, title, class_type_id, starts_at, ends_at)
               values (${id}, 'Reformer E2E', 'reformer', ${start}, ${new Date(start.getTime() + 50 * 60_000)})`
      await tx`insert into booking (id, session_id, resource_id, customer_id, status)
               select ${crypto.randomUUID()}, ${id}, (select id from resource order by position limit 1), customer.id, 'confirmed'
               from customer where email = ${customerEmail}`
    })
  } finally {
    await sql.end()
  }
  return id
}

/** Clase a ~3 días con TODAS las camillas ocupadas (por clientes sin cuenta). Devuelve su id. */
export async function createFullClass(): Promise<string> {
  const url = process.env.DATABASE_URL
  if (!url?.includes('localhost'))
    throw new Error('Los E2E solo corren contra la base local (DATABASE_URL con localhost)')
  const sql = connect(url, 1)
  const id = crypto.randomUUID()
  const start = new Date(Date.now() + 3 * 86_400_000 + Math.floor(Math.random() * 600) * 60_000)
  const tag = crypto.randomUUID().slice(0, 8)
  try {
    await sql.begin(async (tx) => {
      await tx`insert into class_session (id, title, class_type_id, starts_at, ends_at)
               values (${id}, 'Reformer E2E', 'reformer', ${start}, ${new Date(start.getTime() + 50 * 60_000)})`
      const resources = await tx<{ id: string }[]>`select id from resource order by position`
      for (const [i, r] of resources.entries()) {
        const customerId = crypto.randomUUID()
        await tx`insert into customer (id, email, full_name, phone, consent_at)
                 values (${customerId}, ${`lleno-${tag}-${i}@e2e.local`}, ${`Cliente lleno ${i}`}, '70000000', now())`
        await tx`insert into booking (id, session_id, resource_id, customer_id, status)
                 values (${crypto.randomUUID()}, ${id}, ${r.id}, ${customerId}, 'confirmed')`
      }
    })
  } finally {
    await sql.end()
  }
  return id
}

/**
 * Clase con título propio y hora relativa a ahora (`startInMs` negativo = ya empezó), opcionalmente con una
 * reserva confirmada de un cliente. Sirve para probar el panel: títulos únicos para encontrarla entre los datos.
 */
export async function createClassAt(opts: {
  title: string
  startInMs: number
  minutes?: number
  bookingFor?: string
}): Promise<string> {
  const url = process.env.DATABASE_URL
  if (!url?.includes('localhost'))
    throw new Error('Los E2E solo corren contra la base local (DATABASE_URL con localhost)')
  const sql = connect(url, 1)
  const id = crypto.randomUUID()
  const start = new Date(Date.now() + opts.startInMs)
  try {
    await sql.begin(async (tx) => {
      await tx`insert into class_session (id, title, class_type_id, starts_at, ends_at)
               values (${id}, ${opts.title}, 'reformer', ${start}, ${new Date(start.getTime() + (opts.minutes ?? 50) * 60_000)})`
      if (opts.bookingFor) {
        await tx`insert into booking (id, session_id, resource_id, customer_id, status)
                 select ${crypto.randomUUID()}, ${id}, (select id from resource order by position limit 1), customer.id, 'confirmed'
                 from customer where email = ${opts.bookingFor}`
      }
    })
  } finally {
    await sql.end()
  }
  return id
}
