import { searchCustomers } from '@pilates/api'
import { can } from '@pilates/domain'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { container, currentActor } from '@/lib/server'
import { CustomerSearch } from './search'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Clientes' }

export default async function Clientes() {
  const actor = await currentActor()
  if (!actor) redirect('/ingresar')
  if (!can(actor.role, 'customer:manage')) redirect(actor.role === 'customer' ? '/mis-reservas' : '/admin')
  const app = await container()
  const recent = await searchCustomers({ sql: app.sql }, actor, '')

  return (
    <>
      <Link href="/admin" className="text-sm text-brand">
        ← Panel
      </Link>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-brand">Clientes</h1>
      <CustomerSearch
        initial={{
          q: '',
          items: recent.map((c) => ({
            customerId: c.customerId,
            fullName: c.fullName,
            email: c.email,
            phone: c.phone,
          })),
        }}
      />
    </>
  )
}
