import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, type Sql } from './index'

let container: StartedPostgreSqlContainer
let sql: Sql

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-alpine').start()
  sql = connect(container.getConnectionUri())
})

afterAll(async () => {
  await sql?.end()
  await container?.stop()
})

describe('Postgres real (Testcontainers)', () => {
  it('se conecta y responde', async () => {
    const [row] = await sql`select 1 as ok`
    expect(row?.ok).toBe(1)
  })

  it('tiene la extensión btree_gist disponible (constraints de exclusión, STANDARDS §5.2)', async () => {
    await sql`create extension if not exists btree_gist`
    const rows = await sql`select extname from pg_extension where extname = 'btree_gist'`
    expect(rows).toHaveLength(1)
  })

  it('guarda timestamptz en UTC', async () => {
    const [row] = await sql`select '2026-01-15 07:00-04'::timestamptz at time zone 'UTC' as utc`
    expect(new Date(`${row?.utc.toISOString()}`).toISOString()).toBe('2026-01-15T11:00:00.000Z')
  })
})
