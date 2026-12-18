'use client'

import Link from 'next/link'
import { type ReactNode, useEffect, useRef, useState } from 'react'

const linkCls =
  'rounded px-3 py-3 text-sm font-medium text-white/80 transition-colors hover:text-white focus-visible:outline-white'

/** Menú del celular: se cierra al elegir un enlace, con Escape o tocando fuera, y devuelve el foco al botón. */
export function MobileMenu({
  items,
  children,
}: {
  items: readonly (readonly [string, string])[]
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    const onPointer = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  return (
    <div ref={root} className="relative lg:hidden">
      <button
        ref={button}
        type="button"
        aria-label={open ? 'Cerrar menú' : 'Abrir menú'}
        aria-expanded={open}
        aria-controls="menu-movil"
        onClick={() => setOpen((v) => !v)}
        className="flex h-11 w-11 items-center justify-center rounded-lg hover:bg-white/10"
      >
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="h-6 w-6"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        >
          <path d={open ? 'M6 6l12 12M18 6L6 18' : 'M4 7h16M4 12h16M4 17h16'} />
        </svg>
      </button>
      {open && (
        <div
          id="menu-movil"
          className="absolute right-0 top-full mt-2 flex w-64 flex-col gap-0.5 rounded-xl border border-white/10 bg-brand p-2 shadow-2xl"
        >
          {items.map(([label, href]) => (
            <Link key={href} href={href} className={linkCls} onClick={() => setOpen(false)}>
              {label}
            </Link>
          ))}
          <div className="mt-1 flex flex-col gap-2 border-t border-white/10 pt-2">{children}</div>
        </div>
      )}
    </div>
  )
}
