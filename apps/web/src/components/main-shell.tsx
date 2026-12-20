'use client'

import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'

const AUTH_ROUTES = ['/ingresar', '/registro', '/verificar', '/recuperar', '/admin']

/** La página principal y las de acceso ocupan todo el ancho (sus secciones traen su propio fondo); el resto va centrado. */
export function MainShell({ children }: { children: ReactNode }) {
  const path = usePathname()
  const bleed = path === '/' || AUTH_ROUTES.some((r) => path === r || path.startsWith(`${r}/`))
  return <main className={bleed ? 'flex-1' : 'mx-auto w-full max-w-5xl flex-1 px-4 py-8'}>{children}</main>
}
