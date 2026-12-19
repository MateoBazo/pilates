import type { Landing as LandingContent, StudioImage, StudioImages } from '@pilates/studio'
import Image from 'next/image'
import Link from 'next/link'
import type { CSSProperties, ReactNode } from 'react'
import { formatBob, formatTime } from '@/lib/format'
import { safeNext, withNext } from '@/lib/next-path'
import type { WeekDay, WeekSession } from '@/lib/week'
import { Bolt } from './bolt'
import { Parallax, Rayos } from './motion'

export type Images = StudioImages

/** Escalona a los hermanos de una grilla en el revelado (`--i`). */
const step = (n: number) => ({ '--i': Math.min(n, 5) }) as CSSProperties

const h2 = 'font-display text-3xl font-black uppercase leading-[1.05] tracking-tight sm:text-5xl'
const pill =
  'inline-flex min-h-12 items-center justify-center rounded-full px-7 text-sm font-bold transition-transform active:scale-[0.97]'
const pillAccent = `${pill} bg-accent text-ink hover:brightness-95`
const pillDark = `${pill} bg-brand text-white hover:opacity-90`
const pillLight = `${pill} border border-white/60 text-white hover:bg-white/10`

function Eyebrow({ children, light = false }: { children: ReactNode; light?: boolean }) {
  return (
    <p
      className={`flex items-center gap-2 text-xs font-bold uppercase tracking-[.18em] ${light ? 'text-white/85' : 'text-ink/70'}`}
    >
      <Bolt className="h-4 w-4 text-accent" />
      {children}
    </p>
  )
}

/** Eyebrow + título que se escribe + regla amarilla que se estira al entrar en pantalla. */
function SectionHead({ eyebrow, children }: { eyebrow: string; children: ReactNode }) {
  return (
    <div className="seccion__cab" data-rev>
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2 className={`${h2} mt-3`}>{children}</h2>
    </div>
  )
}

function Photo({
  img,
  alt,
  sizes,
  priority = false,
  className = '',
}: {
  img: StudioImage | undefined
  alt: string
  sizes: string
  priority?: boolean
  className?: string
}) {
  if (!img) return <div aria-hidden="true" className={`absolute inset-0 bg-ink/80 ${className}`} />
  return (
    <Image
      src={img}
      alt={alt}
      fill
      sizes={sizes}
      priority={priority}
      placeholder="empty"
      className={`object-cover ${className}`}
    />
  )
}

export function Hero({
  name,
  landing,
  img,
  facts,
}: {
  name: string
  landing: LandingContent
  img: Images
  facts: string[]
}) {
  return (
    <section className="on-dark relative isolate flex min-h-[calc(100svh-3.5rem)] items-end overflow-hidden bg-brand text-white">
      <div aria-hidden="true" data-parallax className="hero__fondo absolute -z-20">
        <Photo img={img.hero} alt="" sizes="100vw" priority />
      </div>
      <Parallax />
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-gradient-to-t from-black/90 via-black/50 to-black/30"
      />
      <div className="hero__contenido mx-auto w-full max-w-6xl px-4 pb-14 pt-32 sm:pb-20">
        {landing.eyebrow && <Eyebrow light>{landing.eyebrow}</Eyebrow>}
        <h1 className="mt-5 font-display text-[clamp(3.25rem,13vw,9rem)] font-black uppercase leading-[.9] tracking-tighter">
          {name}
        </h1>
        {landing.tagline && (
          <p className="mt-5 max-w-xl text-lg text-white/85 sm:text-xl">{landing.tagline}</p>
        )}
        <div className="mt-9 flex flex-wrap gap-3">
          <a href="#horarios" className={pillAccent}>
            Ver horarios
          </a>
          <a href="#paquetes" className={pillLight}>
            Ver paquetes
          </a>
        </div>
        {facts.length > 0 && (
          <ul className="mt-12 flex flex-wrap gap-x-10 gap-y-3 border-t border-white/20 pt-6 text-sm text-white/80">
            {facts.map((f) => (
              <li key={f} className="flex items-center gap-2">
                <Bolt className="h-3.5 w-3.5 text-accent" />
                {f}
              </li>
            ))}
          </ul>
        )}
      </div>
      <a
        href="#horarios"
        className="hero__scroll absolute bottom-3 left-1/2 hidden h-14 w-11 -translate-x-1/2 justify-center text-white/70 hover:text-white lg:flex"
      >
        <span className="sr-only">Bajar a los horarios</span>
        <span aria-hidden="true" className="text-xl">
          ↓
        </span>
      </a>
    </section>
  )
}

/** Horarios de la semana. Reservar exige tener sesión: sin ella, cada clase lleva a ingresar. */
export function Schedule({
  days,
  timezone,
  signedIn,
  isCustomer,
}: {
  days: WeekDay<WeekSession>[]
  timezone: string
  signedIn: boolean
  isCustomer: boolean
}) {
  const total = days.reduce((n, d) => n + d.sessions.length, 0)
  return (
    <section id="horarios" className="bg-white py-20">
      <div className="mx-auto max-w-6xl px-4">
        <SectionHead eyebrow="Horarios">Reserva tu lugar en la semana</SectionHead>

        {!signedIn && (
          <div className="mt-6 flex flex-col gap-4 rounded-2xl bg-accent/20 p-5 sm:flex-row sm:items-center sm:justify-between">
            <p className="max-w-xl text-sm text-ink/80">
              <strong>Para reservar necesitas una cuenta.</strong> Mira los horarios con calma; cuando elijas
              una clase te pediremos que ingreses.
            </p>
            <div className="flex shrink-0 gap-2">
              <Link href="/ingresar" className={pillDark}>
                Ingresar
              </Link>
              <Link href="/registro" className={`${pill} border border-ink/30 text-ink hover:bg-ink/5`}>
                Crear cuenta
              </Link>
            </div>
          </div>
        )}

        {total === 0 ? (
          <p className="mt-10 text-ink/65">Pronto publicaremos los horarios de la semana.</p>
        ) : (
          <ol className="mt-10 grid gap-x-3 gap-y-8 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
            {days.map((d, di) => (
              <li key={d.key} aria-label={`${d.weekday} ${d.date}`} data-rev style={step(di)}>
                <div className="flex items-baseline justify-between border-b-2 border-ink pb-2">
                  <span className="font-display text-xl font-black uppercase">{d.weekday}</span>
                  <span className="text-xs text-ink/65">{d.isToday ? 'Hoy' : d.date}</span>
                </div>
                {d.sessions.length === 0 ? (
                  <p className="mt-3 text-sm text-ink/65">Sin clases</p>
                ) : (
                  <ul className="mt-3 space-y-2">
                    {d.sessions.map((s) => {
                      const full = s.available === 0
                      const time = formatTime(s.startsAt, timezone)
                      const inner = (
                        <>
                          <span className="font-display text-lg font-black tabular-nums">{time}</span>
                          <span className="block text-sm text-ink/70">{s.title}</span>
                          <span
                            className={`mt-2 flex items-center justify-between text-xs ${full ? 'text-red-700' : 'text-ink/65'}`}
                          >
                            <span>{full ? 'Completa' : `${s.available} de ${s.capacity} lugares`}</span>
                            {!full && (
                              <span className="font-bold text-ink underline underline-offset-4">
                                {signedIn && !isCustomer ? 'Ver' : 'Reservar'}
                              </span>
                            )}
                          </span>
                        </>
                      )
                      const box = 'block rounded-xl border border-ink/10 bg-paper px-3.5 py-3'
                      return (
                        <li key={s.id}>
                          {full ? (
                            <div className={`${box} opacity-60`}>{inner}</div>
                          ) : (
                            <Link
                              href={
                                signedIn
                                  ? `/clases/${s.id}`
                                  : withNext('/ingresar', safeNext(`/clases/${s.id}`))
                              }
                              aria-label={`${isCustomer ? 'Reservar' : signedIn ? 'Ver' : 'Ingresar para reservar'} ${s.title}, ${d.weekday} ${d.date}, ${time}`}
                              className={`${box} transition-colors hover:border-ink hover:bg-white`}
                            >
                              {inner}
                            </Link>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        )}
        {signedIn && (
          <p className="mt-8 text-sm text-ink/65">
            Hay más días disponibles en{' '}
            <Link href="/clases" className="font-medium text-ink underline underline-offset-4">
              todas las clases
            </Link>
            .
          </p>
        )}
      </div>
    </section>
  )
}

export function Manifesto({ landing, img }: { landing: LandingContent; img: Images }) {
  const m = landing.manifesto
  if (!m) return null
  return (
    <section className="relative isolate overflow-hidden bg-[#b4b2b0] py-24 text-ink">
      <Photo img={img.texture} alt="" sizes="100vw" className="-z-10" />
      <div className="mx-auto max-w-3xl px-4" data-rev>
        <h2 className={h2}>{m.title}</h2>
        <div className="mt-6 space-y-4 text-base leading-relaxed sm:text-lg">
          {m.paragraphs.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
      </div>
    </section>
  )
}

export function Pillars({ landing, img }: { landing: LandingContent; img: Images }) {
  if (landing.pillars.length === 0) return null
  return (
    <section className="on-dark grid bg-brand text-white md:grid-cols-3">
      {landing.pillars.map((p, i) => (
        <article
          key={p.title}
          className="pilar relative isolate aspect-[3/4] overflow-hidden"
          data-rev
          style={step(i)}
        >
          <Photo
            img={p.image ? img[p.image] : undefined}
            alt=""
            sizes="(min-width: 768px) 33vw, 100vw"
            className="pilar__foto -z-20"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-10 bg-gradient-to-t from-black/85 via-black/10 to-transparent"
          />
          <div className="absolute inset-x-0 bottom-0 p-6 sm:p-8">
            <h3 className="font-display text-3xl font-black uppercase">{p.title}</h3>
            <p className="mt-2 max-w-[30ch] text-sm text-white/80">{p.text}</p>
          </div>
        </article>
      ))}
    </section>
  )
}

export function ClassTypes({ landing }: { landing: LandingContent }) {
  if (landing.classTypes.length === 0) return null
  return (
    <section id="clases" className="bg-paper py-20">
      <div className="mx-auto max-w-6xl px-4">
        <SectionHead eyebrow="Nuestras clases">Elige cómo quieres entrenar</SectionHead>
        <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {landing.classTypes.map((t, i) => (
            <li
              key={t.name}
              className="tarjeta rounded-2xl border border-ink/10 bg-white p-6"
              data-rev
              style={step(i)}
            >
              <h3 className="font-display text-2xl font-black uppercase">{t.name}</h3>
              <p className="mt-1 text-xs font-bold uppercase tracking-wider text-ink/65">
                {t.minutes} min · {t.level}
              </p>
              <p className="mt-3 text-sm text-ink/75">{t.description}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

/** Plano de la sala: dos filas contra las paredes y la del instructor al medio; una camilla «elegida». */
function RoomPlan({ reformers }: { reformers: number }) {
  const top = Math.ceil(reformers / 2)
  const bottom = reformers - top
  const row = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => {
      const k = from + i
      return (
        <span
          key={k}
          style={{ '--n': k <= top ? k - 1 : k } as CSSProperties}
          className={`minicamilla flex h-14 items-center justify-center rounded-md text-xs font-bold ${k === 4 ? 'es-elegida bg-accent text-ink' : 'bg-white/10 text-white/60'}`}
        >
          {k}
        </span>
      )
    })
  const cols = { gridTemplateColumns: `repeat(${top}, minmax(0, 1fr))` }
  return (
    <div aria-hidden="true" className="minisala rounded-2xl bg-brand p-5 sm:p-7">
      <div className="grid gap-2" style={cols}>
        {row(1, top)}
      </div>
      <div className="my-3 flex justify-center">
        <span
          style={{ '--n': top } as CSSProperties}
          className="minicamilla rounded-md border border-dashed border-white/30 px-4 py-2 text-[11px] uppercase tracking-widest text-white/50"
        >
          Instructor
        </span>
      </div>
      <div className="grid gap-2" style={cols}>
        {row(top + 1, bottom)}
      </div>
    </div>
  )
}

export function HowToBook({ landing, reformers }: { landing: LandingContent; reformers: number }) {
  if (landing.steps.length === 0) return null
  return (
    <section id="como-reservar" className="bg-white py-20">
      <div className="mx-auto grid max-w-6xl gap-12 px-4 lg:grid-cols-2 lg:items-center">
        <div className="como__txt" data-rev>
          <SectionHead eyebrow="Cómo reservar">Tu lugar, elegido por ti</SectionHead>
          <ol className="pasos mt-8 space-y-6">
            {landing.steps.map((s, i) => (
              <li key={s.title} className="flex gap-4" style={step(i)}>
                <span
                  aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent font-display font-black"
                >
                  {i + 1}
                </span>
                <div>
                  <h3 className="font-bold">{s.title}</h3>
                  <p className="mt-0.5 text-sm text-ink/70">{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
          <Link href="/registro" className={`${pillDark} mt-9`}>
            Quiero empezar
          </Link>
        </div>
        <div className="como__plano" data-rev>
          <RoomPlan reformers={reformers} />
          <p className="mt-3 text-sm text-ink/65">
            Así ves la sala al reservar: {reformers} camillas, la del instructor al medio y la tuya elegida
            por ti.
          </p>
        </div>
      </div>
    </section>
  )
}

export function Band({ text }: { text?: string | undefined }) {
  if (!text) return null
  return (
    <section className="bg-accent py-20 text-ink">
      <div className="mx-auto max-w-6xl px-4">
        <Rayos />
        <p className="max-w-[16ch] font-display text-4xl font-black uppercase leading-[1.02] tracking-tight sm:text-6xl">
          {text}
        </p>
      </div>
    </section>
  )
}

const initials = (name: string) =>
  name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join('')

export function Coaches({ landing }: { landing: LandingContent }) {
  if (landing.coaches.length === 0) return null
  return (
    <section id="coaches" className="bg-paper py-20">
      <div className="mx-auto max-w-6xl px-4">
        <SectionHead eyebrow="El equipo">Quiénes te dan clase</SectionHead>
        <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {landing.coaches.map((c, i) => (
            <li
              key={c.name}
              className="tarjeta rounded-2xl border border-ink/10 bg-white p-6"
              data-rev
              style={step(i)}
            >
              <span
                aria-hidden="true"
                className="flex h-16 w-16 items-center justify-center rounded-full bg-brand font-display text-xl font-black text-accent"
              >
                {initials(c.name)}
              </span>
              <h3 className="mt-4 text-lg font-bold">{c.name}</h3>
              <p className="text-xs font-bold uppercase tracking-wider text-ink/65">{c.specialty}</p>
              <p className="mt-3 text-sm text-ink/75">{c.bio}</p>
              <p className="mt-3 text-xs text-ink/65">En el estudio desde {c.since}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

export function Moment({ img }: { img: Images }) {
  if (!img.moment) return null
  return (
    <section className="momento__foto relative isolate h-[60svh] min-h-80 overflow-hidden" data-rev>
      <Photo
        img={img.moment}
        alt="Una alumna en plancha sobre el reformer"
        sizes="100vw"
        className="momento__img"
      />
    </section>
  )
}

export interface PackageView {
  id: string
  name: string
  credits: number
  priceCents: number
  validityDays: number
}

export function Packages({ packages }: { packages: PackageView[] }) {
  if (packages.length === 0) return null
  const perClass = (p: PackageView) => p.priceCents / p.credits
  const best = packages
    .filter((p) => p.credits > 1)
    .reduce<PackageView | null>((b, p) => (!b || perClass(p) < perClass(b) ? p : b), null)
  return (
    <section id="paquetes" className="bg-white py-20">
      <div className="mx-auto max-w-6xl px-4">
        <SectionHead eyebrow="Paquetes">Elige el plan que te sirva</SectionHead>
        <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {packages.map((p, i) => {
            const featured = best?.id === p.id
            return (
              <li
                key={p.id}
                data-rev
                style={step(i)}
                className={`tarjeta relative flex flex-col rounded-2xl border p-6 ${featured ? 'border-ink bg-brand text-white' : 'border-ink/10 bg-paper'}`}
              >
                {featured && (
                  <span className="absolute -top-3 left-6 rounded-full bg-accent px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-ink">
                    Mejor precio por clase
                  </span>
                )}
                <h3 className="font-display text-xl font-black uppercase">{p.name}</h3>
                <p className="mt-4 font-display text-4xl font-black tabular-nums">
                  {formatBob(p.priceCents)}
                </p>
                <p className={`mt-1 text-sm ${featured ? 'text-white/70' : 'text-ink/65'}`}>
                  {p.credits > 1 ? `${formatBob(Math.round(perClass(p)))} por clase` : 'Una sola clase'}
                </p>
                <ul className={`mt-5 space-y-1.5 text-sm ${featured ? 'text-white/85' : 'text-ink/75'}`}>
                  <li>
                    {p.credits} {p.credits === 1 ? 'clase' : 'clases'}
                  </li>
                  <li>Vale {p.validityDays} días</li>
                  <li>Eliges tu camilla</li>
                </ul>
              </li>
            )
          })}
        </ul>
        <p className="mt-6 text-sm text-ink/65">
          Pagas en recepción (efectivo, transferencia o QR) y te cargamos los créditos al momento.
        </p>
      </div>
    </section>
  )
}

export function Faq({ landing }: { landing: LandingContent }) {
  if (landing.faq.length === 0) return null
  return (
    <section id="preguntas" className="bg-paper py-20">
      <div className="mx-auto max-w-3xl px-4">
        <SectionHead eyebrow="Preguntas frecuentes">Antes de venir</SectionHead>
        <div className="mt-8 divide-y divide-ink/15 border-y border-ink/15">
          {landing.faq.map((f, i) => (
            <details key={f.question} className="group py-1" data-rev style={step(i)}>
              <summary className="flex min-h-14 cursor-pointer items-center justify-between gap-4 font-bold">
                {f.question}
                <span
                  aria-hidden="true"
                  className="text-2xl font-normal transition-transform group-open:rotate-45"
                >
                  +
                </span>
              </summary>
              <p className="pb-4 text-ink/75">{f.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}

export function Contact({
  address,
  schedule,
  phone,
  whatsappHref,
  instagram,
  mapUrl,
}: {
  address: string
  schedule: string
  phone: string
  whatsappHref: string
  instagram?: string | undefined
  mapUrl?: string | undefined
}) {
  const a = 'font-medium underline underline-offset-4 hover:no-underline'
  return (
    <section id="contacto" className="bg-white py-20">
      <div className="mx-auto max-w-6xl px-4">
        <SectionHead eyebrow="Contacto">Ven a conocernos</SectionHead>
        <dl className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4" data-rev>
          <div>
            <dt className="text-xs font-bold uppercase tracking-wider text-ink/65">Dónde</dt>
            <dd className="mt-2">
              {address}
              {mapUrl && (
                <>
                  <br />
                  <a className={a} href={mapUrl} target="_blank" rel="noopener noreferrer">
                    Cómo llegar ↗
                  </a>
                </>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-bold uppercase tracking-wider text-ink/65">Horario de atención</dt>
            <dd className="mt-2">{schedule}</dd>
          </div>
          <div>
            <dt className="text-xs font-bold uppercase tracking-wider text-ink/65">Llámanos</dt>
            <dd className="mt-2">
              <a className={a} href={`tel:${phone.replace(/[^\d+]/g, '')}`}>
                {phone}
              </a>
            </dd>
          </div>
          <div>
            <dt className="text-xs font-bold uppercase tracking-wider text-ink/65">Escríbenos</dt>
            <dd className="mt-2 space-y-1">
              <a className={`${a} block`} href={whatsappHref} target="_blank" rel="noopener noreferrer">
                WhatsApp ↗
              </a>
              {instagram && (
                <a
                  className={`${a} block`}
                  href={`https://www.instagram.com/${encodeURIComponent(instagram)}/`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  @{instagram} ↗
                </a>
              )}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  )
}
