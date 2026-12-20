import type { Change } from '@pilates/domain'
import type { ReactNode } from 'react'

export const cardCls = 'rounded-2xl border border-ink/10 bg-white p-5'

export function Card({
  title,
  action,
  children,
  className = '',
}: {
  title: string
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`${cardCls} ${className}`}>
      <header className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-ink/70">{title}</h2>
        {action}
      </header>
      <div className="mt-4">{children}</div>
    </section>
  )
}

/** Variación contra el período anterior. Sin base de comparación no se muestra un porcentaje inventado. */
export function Delta({
  change,
  points,
  goodWhen = 'up',
}: {
  change?: Change
  /** Variación en puntos porcentuales (para fracciones). */
  points?: number | null
  goodWhen?: 'up' | 'down'
}) {
  let dir: 'up' | 'down' | 'flat'
  let text: string
  if (points !== undefined) {
    if (points === null) return <span className="text-xs text-ink/50">sin base para comparar</span>
    dir = points > 0 ? 'up' : points < 0 ? 'down' : 'flat'
    text = `${points > 0 ? '+' : ''}${points} pts`
  } else if (change) {
    dir = change.direction
    if (change.pct === null) text = change.diff === 0 ? 'igual' : 'nuevo'
    else text = `${change.pct > 0 ? '+' : ''}${Math.round(change.pct * 100)} %`
  } else return null
  const good = dir === 'flat' ? null : (dir === 'up') === (goodWhen === 'up')
  const tone =
    good === null
      ? 'bg-ink/5 text-ink/65'
      : good
        ? 'bg-emerald-50 text-emerald-800'
        : 'bg-red-50 text-red-800'
  const arrow = dir === 'up' ? '▲' : dir === 'down' ? '▼' : '–'
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${tone}`}
      data-trend={dir}
    >
      <span aria-hidden="true">{arrow}</span>
      <span className="sr-only">{dir === 'up' ? 'Subió' : dir === 'down' ? 'Bajó' : 'Sin cambio'}</span>
      {text}
    </span>
  )
}

export function Kpi({
  label,
  value,
  sub,
  delta,
}: {
  label: string
  value: ReactNode
  sub?: ReactNode
  delta?: ReactNode
}) {
  return (
    <div className={cardCls}>
      <p className="text-xs font-bold uppercase tracking-wide text-ink/60">{label}</p>
      <p className="mt-2 font-display text-3xl font-black tabular-nums leading-none sm:text-4xl">{value}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink/65">
        {delta}
        {sub && <span>{sub}</span>}
      </div>
    </div>
  )
}

/** Barra de progreso (0..1) con valor accesible. */
export function Meter({ value, label, tone = 'bg-brand' }: { value: number; label: string; tone?: string }) {
  const pct = Math.max(0, Math.min(1, value)) * 100
  return (
    <>
      {/* Para lectores de pantalla: el elemento nativo; la barra de abajo es solo decoración */}
      <meter className="sr-only" min={0} max={100} value={Math.round(pct)} aria-label={label}>
        {Math.round(pct)} %
      </meter>
      <div aria-hidden="true" className="h-2 w-full overflow-hidden rounded-full bg-ink/10">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </>
  )
}

export interface BarDatum {
  label: string
  /** Valor para la altura (0..max). */
  value: number
  /** Texto del valor (tooltip y tabla accesible). */
  text: string
}

/**
 * Gráfico de barras por día, en HTML/CSS (sin librería). `max` fija la escala; el valor cero se ve como una
 * marca mínima. Trae una tabla solo para lector de pantalla con los mismos datos.
 */
export function Bars({
  data,
  max,
  caption,
  tone = 'bg-brand',
}: {
  data: BarDatum[]
  max: number
  caption: string
  tone?: string
}) {
  const top = max > 0 ? max : 1
  return (
    <figure>
      <div className="flex h-36 items-end gap-1.5" aria-hidden="true">
        {data.map((d) => (
          <div
            key={d.label}
            className="group flex h-full min-w-0 flex-1 flex-col justify-end"
            title={`${d.label}: ${d.text}`}
          >
            <div
              data-bar
              className={`w-full rounded-t-md ${d.value > 0 ? tone : 'bg-ink/10'} transition-opacity group-hover:opacity-70`}
              style={{ height: `${d.value > 0 ? Math.max(4, (d.value / top) * 100) : 2}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-1.5 text-[10px] tabular-nums text-ink/55" aria-hidden="true">
        {data.map((d, i) => (
          <span key={d.label} className="min-w-0 flex-1 truncate text-center">
            {i % 2 === 0 || data.length <= 7 ? d.label.slice(-2) : ''}
          </span>
        ))}
      </div>
      <figcaption className="sr-only">{caption}</figcaption>
      {/* El contenedor recorta la tabla: una tabla con sr-only por sí sola ignora el ancho y desborda la página */}
      <div className="sr-only">
        <table>
          <caption>{caption}</caption>
          <tbody>
            {data.map((d) => (
              <tr key={d.label}>
                <th scope="row">{d.label}</th>
                <td>{d.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-ink/[0.03] px-4 py-6 text-center text-sm text-ink/60">{children}</p>
}

export function Badge({ children, tone = 'bg-ink/10 text-ink/70' }: { children: ReactNode; tone?: string }) {
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{children}</span>
  )
}
