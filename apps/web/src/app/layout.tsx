import '@studio/theme.css'
import './globals.css'
import { can } from '@pilates/domain'
import type { Metadata } from 'next'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { container, currentActor } from '@/lib/server'
import { logoutAction } from './actions'

export const dynamic = 'force-dynamic'

export async function generateMetadata(): Promise<Metadata> {
  const { studio } = await container()
  return {
    title: { default: studio.config.name, template: `%s · ${studio.config.name}` },
    description: studio.content.hero.subtitle,
  }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { studio } = await container()
  const actor = await currentActor()
  const isStaff = actor !== null && actor.role !== 'customer'
  const link = 'rounded px-2 py-2 text-sm text-ink/80 hover:text-brand'
  return (
    <html lang="es">
      <body className="min-h-screen font-sans antialiased">
        <header className="border-b border-ink/10 bg-white/70 backdrop-blur">
          <nav className="mx-auto flex max-w-5xl flex-wrap items-center gap-1 px-4 py-3">
            <Link href="/" className="mr-auto text-lg font-semibold tracking-tight text-brand">
              {studio.config.name}
            </Link>
            <Link href="/clases" className={link}>
              Clases
            </Link>
            {actor?.role === 'customer' && (
              <Link href="/mis-reservas" className={link}>
                Mis reservas
              </Link>
            )}
            {isStaff && (
              <Link href="/admin" className={link}>
                Panel
              </Link>
            )}
            {actor && can(actor.role, 'report:view') && (
              <Link href="/admin/reportes" className={link}>
                Reportes
              </Link>
            )}
            {actor && can(actor.role, 'customer:manage') && (
              <Link href="/admin/clientes" className={link}>
                Clientes
              </Link>
            )}
            {actor && can(actor.role, 'class:manage') && (
              <Link href="/admin/horarios" className={link}>
                Horarios
              </Link>
            )}
            {actor && can(actor.role, 'payment:confirm') && (
              <Link href="/admin/cobros" className={link}>
                Cobros
              </Link>
            )}
            {actor ? (
              <form action={logoutAction}>
                <button type="submit" className={link}>
                  Salir
                </button>
              </form>
            ) : (
              <>
                <Link href="/ingresar" className={link}>
                  Ingresar
                </Link>
                <Link
                  href="/registro"
                  className="ml-1 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white"
                >
                  Registrarme
                </Link>
              </>
            )}
          </nav>
        </header>
        <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
        <footer className="mt-12 border-t border-ink/10 py-8 text-center text-sm text-ink/60">
          {studio.content.contact.address} · {studio.content.contact.phone}
        </footer>
      </body>
    </html>
  )
}
