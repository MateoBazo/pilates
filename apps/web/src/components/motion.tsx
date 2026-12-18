'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Bolt } from './bolt'

const still = () =>
  typeof window === 'undefined' ||
  !window.IntersectionObserver ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** ¿El navegador sabe atar una animación al scroll? Entonces el revelado lo hace solo el CSS. */
const hasScrollTimeline = () => typeof CSS !== 'undefined' && CSS.supports?.('animation-timeline', 'view()')

/**
 * Plan B del revelado para navegadores sin `animation-timeline`: muestra los `[data-rev]` de la página
 * cuando entran en pantalla, una sola vez cada uno. Lo que ya está a la vista al cargar no se oculta.
 * Corre en layout para que no se vea el parpadeo de mostrar y volver a ocultar. No dibuja nada.
 */
export function Reveal() {
  useLayoutEffect(() => {
    if (still() || hasScrollTimeline()) return
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue
          e.target.classList.replace('es-oculto', 'es-visible')
          obs.unobserve(e.target)
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -8% 0px' },
    )
    for (const el of document.querySelectorAll('[data-rev]')) {
      if (el.getBoundingClientRect().top < window.innerHeight * 0.88) {
        el.classList.add('es-visible')
        continue
      }
      el.classList.add('es-oculto')
      obs.observe(el)
    }
    return () => obs.disconnect()
  }, [])
  return null
}

/** La foto de la portada se queda un poco atrás al bajar (`--paralaje` en el elemento `[data-parallax]`). */
export function Parallax() {
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('[data-parallax]')
    if (!el || still()) return
    let pending = 0
    const paint = () => {
      pending = 0
      el.style.setProperty(
        '--paralaje',
        `${(Math.min(window.scrollY, window.innerHeight) * 0.08).toFixed(1)}px`,
      )
    }
    const onScroll = () => {
      pending ||= requestAnimationFrame(paint)
    }
    paint()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      cancelAnimationFrame(pending)
      el.style.removeProperty('--paralaje')
    }
  }, [])
  return null
}

/** Los cuatro rayos: se apagan solo si el script corre y se encienden una vez, al entrar en pantalla. */
export function Rayos() {
  const ref = useRef<HTMLDivElement>(null)
  const [state, setState] = useState('')
  useEffect(() => {
    const el = ref.current
    if (!el || still() || el.getBoundingClientRect().bottom < 0) return
    setState(' es-apagado')
    const obs = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return
        setState(' es-encendido')
        obs.disconnect()
      },
      { threshold: 1, rootMargin: '0px 0px -15% 0px' },
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [])
  return (
    <div ref={ref} className={`frase__rayos mb-6 flex gap-5 text-ink${state}`} aria-hidden="true">
      {[1, 2, 3, 4].map((n) => (
        <Bolt key={n} className="rayo h-10 w-10" />
      ))}
    </div>
  )
}

/** Marca en el menú la sección que se está leyendo (solo en la página principal). */
export function SectionSpy({ ids }: { ids: readonly string[] }) {
  const key = ids.join(',')
  useEffect(() => {
    if (window.location.pathname !== '/' || !window.IntersectionObserver) return
    const list = key.split(',')
    const seen = new Set<string>()
    const mark = () => {
      const current = list.find((id) => seen.has(id)) ?? null
      for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href^="/#"]')) {
        if (a.getAttribute('href') === `/#${current}`) a.setAttribute('data-aca', '')
        else a.removeAttribute('data-aca')
      }
    }
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) seen.add(e.target.id)
          else seen.delete(e.target.id)
        }
        mark()
      },
      { rootMargin: '-48% 0px -48% 0px' },
    )
    for (const id of list) {
      const el = document.getElementById(id)
      if (el) obs.observe(el)
    }
    return () => obs.disconnect()
  }, [key])
  return null
}
