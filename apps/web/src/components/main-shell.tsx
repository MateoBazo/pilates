'use client'

import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'

/** La página principal ocupa todo el ancho (sus secciones traen su propio fondo); el resto va centrado. */
export function MainShell({ children }: { children: ReactNode }) {
  const home = usePathname() === '/'
  return <main className={home ? 'flex-1' : 'mx-auto w-full max-w-5xl flex-1 px-4 py-8'}>{children}</main>
}
