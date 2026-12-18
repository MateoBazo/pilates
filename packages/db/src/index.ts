import postgres from 'postgres'

export type Sql = postgres.Sql

/** Abre una conexión a Postgres. La URL viene del entorno de cada instalación (STANDARDS §4.5). */
export function connect(url: string): Sql {
  return postgres(url, { max: 5, onnotice: () => {} })
}
