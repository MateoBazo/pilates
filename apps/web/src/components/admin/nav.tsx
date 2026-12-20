'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

export interface NavItem {
  href: string
  label: string
  /** Trazo SVG (24×24) del icono. */
  icon: string
}

/** Barra lateral en escritorio; pestañas con desplazamiento en el celular. La página actual se marca. */
export function AdminNav({ items }: { items: NavItem[] }) {
  const path = usePathname()
  const active = (href: string) => (href === '/admin' ? path === '/admin' : path.startsWith(href))
  return (
    <nav aria-label="Panel" className="min-w-0 lg:sticky lg:top-20">
      <ul className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-2 lg:mx-0 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:px-0 lg:pb-0">
        {items.map((it) => {
          const on = active(it.href)
          return (
            <li key={it.href} className="shrink-0">
              <Link
                href={it.href}
                aria-current={on ? 'page' : undefined}
                className={`flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                  on ? 'bg-brand text-white' : 'text-ink/75 hover:bg-ink/5 hover:text-ink'
                }`}
              >
                <svg
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  className="size-[18px] shrink-0"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d={it.icon} />
                </svg>
                {it.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
