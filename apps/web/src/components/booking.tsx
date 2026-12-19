import Link from 'next/link'
import { BOOKING_ANCHOR, bookingUrl } from '@/lib/booking-url'
import { formatDay, formatTime } from '@/lib/format'
import { withNext } from '@/lib/next-path'
import { Notice } from '@/lib/ui'
import type { WeekDay, WeekSession } from '@/lib/week'
import { reserveAction } from '../app/actions'
import { Bolt } from './bolt'

const pill =
  'inline-flex min-h-12 items-center justify-center rounded-full px-7 text-sm font-bold transition-transform active:scale-[0.97]'
const pillDark = `${pill} bg-brand text-white hover:opacity-90`
const pillLine = `${pill} border border-ink/30 text-ink hover:bg-ink/5`

export interface ChosenSession {
  id: string
  title: string
  startsAt: Date
  endsAt: Date
}
export interface Seat {
  resourceId: string
  label: string
  taken: boolean
}
export type Viewer = 'guest' | 'customer' | 'staff'

export interface BookingProps {
  days: WeekDay<WeekSession>[]
  timezone: string
  /** Día elegido ("YYYY-MM-DD"). */
  dia: string
  session: ChosenSession | null
  seats: Seat[]
  camilla: Seat | null
  viewer: Viewer
  credits: number | null
  freeCancelHours: number
  /** Una clave por pantalla: si se envía dos veces (doble clic) se reserva una sola vez. */
  idempotencyKey: string
  error: string | undefined
  /** Reserva recién hecha (paso final). */
  done: { title: string; when: string; resourceLabel: string; whatsappHref: string } | null
}

type Step = 1 | 2 | 3 | 4

const STEPS = ['Día y hora', 'Camilla', 'Confirmar'] as const

function Stepper({ step, links }: { step: Step; links: (string | null)[] }) {
  return (
    <ol className="flex items-center gap-2 text-sm" aria-label="Pasos de la reserva">
      {STEPS.map((label, i) => {
        const n = i + 1
        const current = step === n
        const finished = step > n
        const dot = `grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold ${
          current ? 'bg-brand text-white' : finished ? 'bg-accent text-ink' : 'bg-ink/10 text-ink/60'
        }`
        const inner = (
          <>
            <span className={dot}>{finished ? '✓' : n}</span>
            <span className={`hidden sm:inline ${current ? 'font-bold' : 'text-ink/70'}`}>{label}</span>
          </>
        )
        const href = links[i]
        return (
          <li key={label} className="flex items-center gap-2" aria-current={current ? 'step' : undefined}>
            {i > 0 && <span aria-hidden="true" className="h-px w-5 bg-ink/20 sm:w-10" />}
            {finished && href ? (
              <Link
                href={href}
                className="flex items-center gap-2 hover:underline"
                aria-label={`Volver al paso ${n}: ${label}`}
              >
                {inner}
              </Link>
            ) : (
              <span className="flex items-center gap-2">{inner}</span>
            )}
          </li>
        )
      })}
    </ol>
  )
}

function Summary({
  session,
  timezone,
  camilla,
}: {
  session: ChosenSession
  timezone: string
  camilla?: string
}) {
  return (
    <p className="rounded-xl bg-paper px-4 py-3 text-sm">
      <strong>{session.title}</strong> · {formatDay(session.startsAt, timezone)} ·{' '}
      {formatTime(session.startsAt, timezone)} a {formatTime(session.endsAt, timezone)}
      {camilla && <> · {camilla}</>}
    </p>
  )
}

/**
 * Reserva en la portada, por pasos: 1 día y hora → 2 camilla → 3 confirmar → listo. El estado va en la URL, así que
 * «atrás» vuelve al paso anterior. Quien no ha ingresado llega hasta el paso 3 y ahí se le pide ingresar (y vuelve).
 */
export function Booking(p: BookingProps) {
  const { session, camilla, days, timezone, dia } = p
  const step: Step = p.done ? 4 : !session ? 1 : !camilla ? 2 : 3
  const day = days.find((d) => d.key === dia) ?? days[0]
  const total = days.reduce((n, d) => n + d.sessions.length, 0)
  const toDay = (key: string) => bookingUrl({ dia: key })
  const toSession = session ? bookingUrl({ dia, clase: session.id }) : null
  const nextHere = session ? `/clases/${session.id}${camilla ? `?camilla=${camilla.resourceId}` : ''}` : null

  return (
    <div
      id={BOOKING_ANCHOR}
      className="mt-8 scroll-mt-20 rounded-3xl border border-ink/10 bg-paper p-4 sm:p-8"
    >
      <Stepper step={step} links={[bookingUrl({ dia }), toSession, null]} />
      <div className="mt-6" aria-live="polite">
        <Notice error={p.error} />
      </div>

      {total === 0 && step === 1 && <p className="text-ink/65">Pronto publicaremos los horarios.</p>}

      {step === 1 && total > 0 && day && (
        <section aria-label="Paso 1: día y hora">
          <h3 className="font-display text-2xl font-black uppercase">Elige el día y la hora</h3>
          <ul className="mt-4 flex gap-2 overflow-x-auto pb-2" aria-label="Días">
            {days.map((d) => {
              const on = d.key === day.key
              return (
                <li key={d.key} className="shrink-0">
                  <Link
                    href={toDay(d.key)}
                    aria-current={on ? 'true' : undefined}
                    aria-label={`${d.weekday} ${d.date}${d.sessions.length === 0 ? ', sin clases' : ''}`}
                    className={`flex min-w-16 flex-col items-center rounded-2xl border px-3 py-2 transition-colors ${
                      on ? 'border-ink bg-brand text-white' : 'border-ink/15 bg-white hover:border-ink'
                    } ${d.sessions.length === 0 && !on ? 'opacity-50' : ''}`}
                  >
                    <span className="text-xs font-bold uppercase">{d.weekday}</span>
                    <span className="text-sm tabular-nums">{d.isToday ? 'Hoy' : d.date}</span>
                  </Link>
                </li>
              )
            })}
          </ul>
          {day.sessions.length === 0 ? (
            <p className="mt-6 text-ink/65">No hay clases este día. Prueba con otro.</p>
          ) : (
            <ul className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {day.sessions.map((s) => {
                const full = s.available === 0
                const time = formatTime(s.startsAt, timezone)
                const box =
                  'flex items-center justify-between gap-3 rounded-xl border border-ink/10 bg-white px-4 py-3'
                const inner = (
                  <>
                    <span>
                      <span className="font-display text-xl font-black tabular-nums">{time}</span>
                      <span className="block text-sm text-ink/70">{s.title}</span>
                    </span>
                    <span className={`text-right text-xs ${full ? 'text-red-700' : 'text-ink/65'}`}>
                      {full ? 'Completa' : `${s.available} de ${s.capacity} lugares`}
                    </span>
                  </>
                )
                return (
                  <li key={s.id}>
                    {full ? (
                      <div className={`${box} opacity-60`}>{inner}</div>
                    ) : (
                      <Link
                        href={bookingUrl({ dia: day.key, clase: s.id })}
                        aria-label={`Elegir ${s.title}, ${day.weekday} ${day.date}, ${time}`}
                        className={`${box} transition-colors hover:border-ink`}
                      >
                        {inner}
                      </Link>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}

      {step === 2 && session && (
        <section aria-label="Paso 2: camilla">
          <h3 className="font-display text-2xl font-black uppercase">Elige tu camilla</h3>
          <div className="mt-3">
            <Summary session={session} timezone={timezone} />
          </div>
          <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {p.seats.map((s) => {
              const base =
                'flex min-h-20 w-full flex-col items-center justify-center rounded-xl border text-sm'
              return (
                <li key={s.resourceId}>
                  {s.taken ? (
                    <div className={`${base} border-ink/10 bg-ink/5 text-ink/40`}>
                      <span className="font-medium">{s.label}</span>
                      <span className="text-xs">Ocupada</span>
                    </div>
                  ) : (
                    <Link
                      href={bookingUrl({ dia, clase: session.id, camilla: s.resourceId })}
                      aria-label={`Elegir ${s.label}`}
                      className={`${base} border-ink/30 bg-white transition-colors hover:border-ink hover:bg-brand hover:text-white active:scale-[0.98]`}
                    >
                      <span className="font-medium">{s.label}</span>
                      <span className="text-xs">Libre</span>
                    </Link>
                  )}
                </li>
              )
            })}
          </ul>
          <div className="mt-6">
            <Link href={bookingUrl({ dia })} className="text-sm font-medium underline underline-offset-4">
              ← Cambiar día u hora
            </Link>
          </div>
        </section>
      )}

      {step === 3 && session && camilla && (
        <section aria-label="Paso 3: confirmar">
          <h3 className="font-display text-2xl font-black uppercase">Confirma tu reserva</h3>
          <dl className="mt-4 grid max-w-xl gap-x-6 gap-y-2 rounded-2xl bg-white p-5 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-ink/65">Clase</dt>
            <dd className="font-medium">{session.title}</dd>
            <dt className="text-ink/65">Día</dt>
            <dd className="font-medium">{formatDay(session.startsAt, timezone)}</dd>
            <dt className="text-ink/65">Hora</dt>
            <dd className="font-medium">
              {formatTime(session.startsAt, timezone)} a {formatTime(session.endsAt, timezone)}
            </dd>
            <dt className="text-ink/65">Camilla</dt>
            <dd className="font-medium">{camilla.label}</dd>
            <dt className="text-ink/65">Costo</dt>
            <dd className="font-medium">1 crédito</dd>
          </dl>
          <p className="mt-3 max-w-xl text-sm text-ink/65">
            Cancelando con más de {p.freeCancelHours} horas de anticipación recuperas tu crédito.
          </p>

          {p.viewer === 'customer' && (p.credits ?? 0) > 0 && (
            <form action={reserveAction} className="mt-6 flex flex-wrap items-center gap-3">
              <input type="hidden" name="sessionId" value={session.id} />
              <input type="hidden" name="resourceId" value={camilla.resourceId} />
              <input type="hidden" name="idempotencyKey" value={p.idempotencyKey} />
              <button type="submit" className={pillDark}>
                Confirmar reserva
              </button>
              <span className="text-sm text-ink/65">
                Tienes <strong className="tabular-nums">{p.credits}</strong>{' '}
                {p.credits === 1 ? 'crédito' : 'créditos'}.
              </span>
            </form>
          )}
          {p.viewer === 'customer' && (p.credits ?? 0) === 0 && (
            <p className="mt-6 max-w-xl rounded-xl bg-accent/25 p-4 text-sm">
              <strong>No tienes créditos.</strong> Compra un paquete en recepción (o escríbenos por WhatsApp)
              y vuelve para confirmar: tu camilla queda libre hasta entonces.
            </p>
          )}
          {p.viewer === 'guest' && nextHere && (
            <div className="mt-6 max-w-xl rounded-xl bg-accent/25 p-4">
              <p className="flex items-start gap-2 text-sm">
                <Bolt className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  <strong>Último paso: ingresa para confirmar.</strong> Al volver, tu camilla estará
                  esperando.
                </span>
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href={withNext('/ingresar', nextHere)} className={pillDark}>
                  Ingresar
                </Link>
                <Link href={withNext('/registro', nextHere)} className={pillLine}>
                  Crear cuenta
                </Link>
              </div>
            </div>
          )}
          {p.viewer === 'staff' && (
            <p className="mt-6 max-w-xl rounded-xl bg-ink/5 p-4 text-sm">
              Ingresaste como equipo del estudio: las reservas las hacen los clientes (o desde el panel).{' '}
              <Link href="/admin" className="font-medium underline underline-offset-4">
                Ir al panel
              </Link>
            </p>
          )}
          <div className="mt-6">
            <Link href={toSession ?? '#'} className="text-sm font-medium underline underline-offset-4">
              ← Cambiar camilla
            </Link>
          </div>
        </section>
      )}

      {step === 4 && p.done && (
        <section aria-label="Reserva confirmada" className="text-center sm:text-left">
          <p className="grid size-14 place-items-center rounded-full bg-accent text-2xl font-black sm:mx-0">
            ✓
          </p>
          <h3 className="mt-4 font-display text-3xl font-black uppercase">Tu reserva ya está confirmada</h3>
          <p className="mt-2 text-ink/75">
            {p.done.title} · {p.done.when} · {p.done.resourceLabel}. Avísale al estudio por WhatsApp para que
            la tengan presente.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3 sm:justify-start">
            <a
              href={p.done.whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className={`${pill} bg-[#25D366] text-black hover:opacity-90`}
            >
              Avisar al estudio por WhatsApp
            </a>
            <Link href="/mis-reservas" className={pillLine}>
              Ver mis reservas
            </Link>
            <Link href={bookingUrl({})} className={pillLine}>
              Reservar otra clase
            </Link>
          </div>
        </section>
      )}
    </div>
  )
}
