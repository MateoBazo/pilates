import postgres from 'postgres'

export type Sql = postgres.Sql

/** Abre una conexión a Postgres. La URL viene del entorno de cada instalación (STANDARDS §4.5). */
export function connect(url: string, max = 20): Sql {
  return postgres(url, { max, onnotice: () => {} })
}

export * from './auth-repo'
export * from './install'
export * from './migrate'
export * from './outbox-repo'
export * from './repo'
export * from './schedule-repo'
