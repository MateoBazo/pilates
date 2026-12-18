import type { Sql } from './index'

/**
 * Siembra las camillas del estudio. Idempotente: correrlo de nuevo no duplica ni falla
 * (clave: la etiqueta). Devuelve cuántas camillas se crearon en esta ejecución.
 */
export async function installResources(
  sql: Sql,
  resources: ReadonlyArray<{ label: string; position: number }>,
): Promise<number> {
  let created = 0
  await sql.begin(async (tx) => {
    for (const r of resources) {
      const rows = await tx`
        insert into resource (label, position) values (${r.label}, ${r.position})
        on conflict do nothing returning id`
      created += rows.length
    }
  })
  return created
}
