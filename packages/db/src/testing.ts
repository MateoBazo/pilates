import { randomUUID } from 'node:crypto'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { connect, type Sql } from './index'
import { migrate } from './migrate'

export interface TestDatabase {
  sql: Sql
  stop(): Promise<void>
}

/** Postgres real y descartable con todas las migraciones aplicadas. Solo para tests. */
export async function startTestDatabase(): Promise<TestDatabase> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer('postgres:17-alpine').start()
  const sql = connect(container.getConnectionUri())
  await migrate(sql)
  return {
    sql,
    async stop() {
      await sql.end()
      await container.stop()
    },
  }
}

export async function seedCustomer(sql: Sql, name = 'Cliente de prueba'): Promise<string> {
  const id = randomUUID()
  await sql`insert into customer (id, full_name, phone) values (${id}, ${name}, '70000000')`
  return id
}

export async function seedResources(sql: Sql, count: number): Promise<string[]> {
  const ids: string[] = []
  for (let i = 1; i <= count; i++) {
    const id = randomUUID()
    await sql`insert into resource (id, label, position) values (${id}, ${`Camilla ${i}`}, ${i})`
    ids.push(id)
  }
  return ids
}

export async function seedSession(sql: Sql, startsAt: Date, title = 'Reformer'): Promise<string> {
  const id = randomUUID()
  const endsAt = new Date(startsAt.getTime() + 50 * 60_000)
  await sql`insert into class_session (id, title, starts_at, ends_at) values (${id}, ${title}, ${startsAt}, ${endsAt})`
  return id
}

export async function seedPurchase(
  sql: Sql,
  customerId: string,
  credits: number,
  expiresAt: Date,
  occurredAt: Date,
): Promise<string> {
  const lotId = randomUUID()
  await sql`insert into credit_ledger (id, customer_id, lot_id, kind, credits, expires_at, occurred_at)
            values (${randomUUID()}, ${customerId}, ${lotId}, 'purchase', ${credits}, ${expiresAt}, ${occurredAt})`
  return lotId
}
