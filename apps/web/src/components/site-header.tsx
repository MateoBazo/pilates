import type { Role } from '@pilates/domain'
import Link from 'next/link'
import { logoutAction } from '@/app/actions'
import { Bolt } from './bolt'
import { HeaderFrame } from './header-frame'
import { MobileMenu } from './mobile-menu'
import { SectionSpy } from './motion'

const sections = [
  ['Horarios', '/#horarios'],
  ['Clases', '/#clases'],
  ['Cómo reservar', '/#como-reservar'],
  ['Coaches', '/#coaches'],
  ['Paquetes', '/#paquetes'],
  ['Contacto', '/#contacto'],
] as const

const linkCls =
  'relative rounded px-3 py-2 text-sm font-medium text-white/80 transition-colors hover:text-white focus-visible:outline-white'

export function SiteHeader({ name, role }: { name: string; role: Role | null }) {
  const account: [string, string][] = []
  if (role === 'customer') account.push(['Mis reservas', '/mis-reservas'])
  // El equipo tiene su propio menú lateral en el panel: aquí basta un acceso.
  if (role && role !== 'customer') account.push(['Panel', '/admin'])

  const auth = role ? (
    <form action={logoutAction}>
      <button type="submit" className={linkCls}>
        Salir
      </button>
    </form>
  ) : (
    <>
      <Link href="/ingresar" className={linkCls}>
        Ingresar
      </Link>
      <Link
        href="/registro"
        className="inline-flex min-h-10 items-center rounded-full bg-accent px-5 text-sm font-bold text-ink transition-transform hover:brightness-95 active:scale-[0.97]"
      >
        Registrarme
      </Link>
    </>
  )

  return (
    <HeaderFrame>
      <nav aria-label="Principal" className="mx-auto flex max-w-6xl items-center gap-1 px-4 py-2.5">
        <Link
          href="/"
          className="mr-auto flex items-center gap-1.5 font-display text-xl font-black uppercase tracking-tight"
        >
          {name}
          <Bolt className="h-4 w-4 text-accent" />
        </Link>

        <div className="hidden items-center lg:flex">
          {sections.map(([label, href]) => (
            <Link key={href} href={href} className={linkCls}>
              {label}
            </Link>
          ))}
        </div>
        <div className="hidden items-center gap-1 lg:flex">
          {account.length > 0 && <span aria-hidden="true" className="mx-2 h-5 w-px bg-white/25" />}
          {account.map(([label, href]) => (
            <Link key={href} href={href} className={linkCls}>
              {label}
            </Link>
          ))}
          {auth}
        </div>

        {/* Celular: el mismo contenido en un menú desplegable. */}
        <SectionSpy ids={sections.map(([, href]) => href.slice(2))} />
        <MobileMenu key={role ?? 'guest'} items={[...sections, ...account]}>
          {auth}
        </MobileMenu>
      </nav>
    </HeaderFrame>
  )
}
