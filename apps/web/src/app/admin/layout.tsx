import { can } from '@pilates/domain'
import type { ReactNode } from 'react'
import { AdminNav, type NavItem } from '@/components/admin/nav'
import { currentActor } from '@/lib/server'

// Trazos de iconos (estilo línea, 24×24)
const ICON = {
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  calendar: 'M7 3v4M17 3v4M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  users:
    'M16 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM21 20v-1a4 4 0 0 0-3-3.9M16 4.1a3.5 3.5 0 0 1 0 6.8',
  cash: 'M3 7h18v10H3zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 10v.01M18 14v.01',
  clock: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
} as const

/** Marco del panel: menú lateral (según el rol) y contenido ancho. Cada página sigue validando su propio acceso. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const actor = await currentActor()
  const role = actor?.role
  const items: NavItem[] = []
  if (role && role !== 'customer') {
    items.push({ href: '/admin', label: 'Resumen', icon: ICON.home })
    items.push({ href: '/admin/agenda', label: 'Agenda', icon: ICON.calendar })
    if (can(role, 'customer:manage'))
      items.push({ href: '/admin/clientes', label: 'Clientes', icon: ICON.users })
    if (can(role, 'payment:confirm')) items.push({ href: '/admin/cobros', label: 'Cobros', icon: ICON.cash })
    if (can(role, 'class:manage'))
      items.push({ href: '/admin/horarios', label: 'Horarios', icon: ICON.clock })
    if (can(role, 'report:view')) items.push({ href: '/admin/reportes', label: 'Reportes', icon: ICON.chart })
  }
  if (items.length === 0) return <div className="mx-auto w-full max-w-5xl px-4 py-8">{children}</div>
  return (
    <div className="bg-paper">
      <div className="mx-auto grid w-full max-w-7xl grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-10 lg:py-10">
        <AdminNav items={items} />
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  )
}
