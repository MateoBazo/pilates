import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Sql } from './index'

// Se calcula al migrar, no al importar: la web importa este paquete y no debe evaluar rutas del disco al cargarlo.
const migrationsDirectory = () => join(fileURLToPath(new URL('.', import.meta.url)), '..', 'migrations')

/**
 * Aplica las migraciones SQL pendientes, en orden y cada una en su transacción.
 * Un lock consultivo evita que dos procesos migren a la vez. Devuelve los nombres aplicados.
 */
export async function migrate(sql: Sql): Promise<string[]> {
  const migrationsDir = migrationsDirectory()
  const files = readdirSync(migrationsDir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort()
  const applied: string[] = []

  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(8_000_001)`
    await tx`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`
    const done = new Set(
      (await tx<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name),
    )
    for (const file of files) {
      if (done.has(file)) continue
      await tx.unsafe(readFileSync(join(migrationsDir, file), 'utf8'))
      await tx`insert into schema_migrations (name) values (${file})`
      applied.push(file)
    }
  })
  return applied
}
