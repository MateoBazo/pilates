'use client'

import { usePathname } from 'next/navigation'
import { type ReactNode, useEffect, useState } from 'react'

/**
 * Marco de la barra superior. En la portada va transparente sobre la foto del hero y, al bajar, toma fondo oscuro
 * con desenfoque para que se lea sobre cualquier sección. En las demás páginas (fondo claro) es siempre sólida.
 */
export function HeaderFrame({ children }: { children: ReactNode }) {
  const home = usePathname() === '/'
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const transparent = home && !scrolled
  return (
    <header
      data-transparent={transparent}
      className={`on-dark top-0 z-50 text-white transition-colors duration-300 ${
        home ? 'fixed inset-x-0' : 'sticky'
      } ${transparent ? 'bg-transparent' : home ? 'bg-brand/90 backdrop-blur-md' : 'bg-brand'}`}
    >
      {children}
    </header>
  )
}
