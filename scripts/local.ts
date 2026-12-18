/**
 * Entorno local para probar a mano (no toca producción).
 *   pnpm local:up      Postgres + buzón de correo, y crea .env.local si no existe
 *   pnpm local:seed    datos de prueba (idempotente: se puede repetir)
 *   pnpm local:down    apaga los contenedores
 *   pnpm local:reset   apaga y BORRA los datos locales
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync } from 'node:fs'
import { bootstrapOwner, createTemplate, hashPassword, materializeSessions } from '@pilates/api'
import { connect, installResources, migrate, type Sql } from '@pilates/db'
import { systemClock } from '@pilates/domain'
import { loadStudio, resourcesFromConfig } from '@pilates/studio'

const root = new URL('..', import.meta.url).pathname
const studiosDir = `${root}studios`
const [command] = process.argv.slice(2)
const OWNER_EMAIL = 'owner@pilatesbo.local'
const DEMO_EMAIL = 'cliente@pilatesbo.local'
// SOLO para el entorno local (el seed se niega a correr contra otra base). Nunca uses estas en un estudio real.
const OWNER_PASSWORD = 'owner-local-2026'
const DEMO_PASSWORD = 'cliente-local-2026'

const compose = (...args: string[]) =>
  execFileSync('docker', ['compose', ...args], { cwd: root, stdio: 'inherit' })

function loadEnv(): void {
  const file = `${root}.env.local`
  if (!existsSync(file)) throw new Error('falta .env.local: corre primero `pnpm local:up`')
  process.loadEnvFile(file)
}

async function seed(): Promise<void> {
  loadEnv()
  const dbUrl = process.env.DATABASE_URL ?? ''
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(dbUrl)) {
    throw new Error('El seed local fija contraseñas conocidas y solo corre contra una base en localhost')
  }
  const studio = await loadStudio(studiosDir, process.env.STUDIO_SLUG ?? 'pilates-bo')
  const sql = connect(process.env.DATABASE_URL as string, 4)
  try {
    const applied = await migrate(sql)
    const resources = await installResources(sql, resourcesFromConfig(studio.config))
    console.log(`✔ base lista (${applied.length} migraciones nuevas, ${resources} camillas nuevas)`)

    const [owner] = await sql`select id from app_user where email = ${OWNER_EMAIL}`
    if (!owner) await bootstrapOwner({ sql }, { email: OWNER_EMAIL, fullName: 'Owner de prueba' })
    const actor = { userId: owner?.id ?? (await ownerId(sql)), role: 'owner' as const }
    await sql`update app_user set password_hash = ${await hashPassword(OWNER_PASSWORD)}, email_verified_at = coalesce(email_verified_at, now())
              where email = ${OWNER_EMAIL} and password_hash is null`

    const deps = { sql, clock: systemClock }
    const existing = await sql`select 1 from class_template limit 1`
    if (existing.length === 0) {
      const rows = [
        ...[1, 2, 3, 4, 5].flatMap((weekday) => [
          { weekday, startTime: '07:00' },
          { weekday, startTime: '09:00' },
          { weekday, startTime: '19:00' },
        ]),
        { weekday: 6, startTime: '09:00' },
      ]
      for (const r of rows) {
        await createTemplate(deps, actor, {
          title: 'Reformer',
          classTypeId: 'reformer',
          weekday: r.weekday,
          startTime: r.startTime,
          durationMinutes: 50,
        })
      }
      console.log(`✔ ${rows.length} horarios semanales de ejemplo`)
    }
    const today = new Date().toISOString().slice(0, 10)
    const to = new Date(Date.now() + 21 * 86_400_000).toISOString().slice(0, 10)
    const out = await materializeSessions(deps, actor, {
      timezone: studio.config.timezone,
      fromDate: today,
      toDate: to,
    })
    console.log(`✔ clases próximas: ${out.created} nuevas, ${out.existing} ya existían`)

    await ensureDemoCustomer(sql)
    console.log(`
Listo. Para probar:
  Buzón de correo (códigos): http://localhost:8025
  Owner:   ${OWNER_EMAIL}   contraseña: ${OWNER_PASSWORD}
  Cliente: ${DEMO_EMAIL}  contraseña: ${DEMO_PASSWORD}  (ya tiene 8 créditos)
  También puedes registrarte con cualquier correo y una contraseña tuya: el código llega al buzón.`)
  } finally {
    await sql.end()
  }
}

async function ownerId(sql: Sql): Promise<string> {
  const [o] = await sql<{ id: string }[]>`select id from app_user where email = ${OWNER_EMAIL}`
  if (!o) throw new Error('no se pudo crear el owner')
  return o.id
}

async function ensureDemoCustomer(sql: Sql): Promise<void> {
  const [has] = await sql`select 1 from app_user where email = ${DEMO_EMAIL}`
  if (has) {
    // Base creada antes de existir las contraseñas: se la ponemos (solo si no tiene una).
    await sql`update app_user set password_hash = ${await hashPassword(DEMO_PASSWORD)}, email_verified_at = coalesce(email_verified_at, now())
              where email = ${DEMO_EMAIL} and password_hash is null`
    return
  }
  const customerId = crypto.randomUUID()
  const now = new Date()
  const passwordHash = await hashPassword(DEMO_PASSWORD)
  await sql.begin(async (tx) => {
    await tx`insert into customer (id, email, full_name, phone, consent_at) values (${customerId}, ${DEMO_EMAIL}, 'Cliente de Prueba', '70000000', ${now})`
    await tx`insert into app_user (id, email, full_name, role, customer_id, email_verified_at, password_hash) values (${crypto.randomUUID()}, ${DEMO_EMAIL}, 'Cliente de Prueba', 'customer', ${customerId}, ${now}, ${passwordHash})`
    await tx`insert into credit_ledger (id, customer_id, lot_id, kind, credits, expires_at, occurred_at)
             values (${crypto.randomUUID()}, ${customerId}, ${crypto.randomUUID()}, 'purchase', 8, ${new Date(now.getTime() + 60 * 86_400_000)}, ${now})`
  })
  console.log(`✔ cliente de prueba ${DEMO_EMAIL} con 8 créditos`)
}

async function main(): Promise<void> {
  if (command === 'up') {
    if (!existsSync(`${root}.env.local`)) {
      copyFileSync(`${root}.env.local.example`, `${root}.env.local`)
      console.log('✔ creado .env.local')
    }
    compose('up', '-d', '--wait')
    console.log('✔ Postgres y buzón de correo arriba. Siguiente: pnpm local:seed')
  } else if (command === 'seed') {
    await seed()
  } else if (command === 'down') {
    compose('down')
  } else if (command === 'reset') {
    compose('down', '-v')
    console.log('✔ datos locales borrados')
  } else {
    throw new Error('comandos: up | seed | down | reset')
  }
}

main().catch((e: unknown) => {
  console.error(`✖ ${e instanceof Error ? e.message : String(e)}`)
  process.exit(1)
})
