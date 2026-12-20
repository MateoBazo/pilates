/**
 * Estadísticas del estudio (pura, sin base de datos). Las fracciones van de 0 a 1; `null` = no hay datos
 * para calcularlas (nunca se inventa un 0 % ni un 100 %).
 */
export interface SessionStat {
  readonly status: 'scheduled' | 'cancelled'
  /** Camillas de la sala. */
  readonly capacity: number
  /** Reservas que ocupan camilla (confirmadas, asistió, no vino). */
  readonly booked: number
  readonly attended: number
  readonly noShow: number
}

export interface SessionsSummary {
  readonly sessions: number
  readonly cancelledSessions: number
  readonly booked: number
  readonly attended: number
  readonly noShow: number
  /** Reservas / camillas disponibles, solo en clases NO canceladas. */
  readonly occupancy: number | null
  /** Asistió / (asistió + no vino): solo cuenta clases donde ya se marcó. */
  readonly attendanceRate: number | null
}

export function summarizeSessions(stats: readonly SessionStat[]): SessionsSummary {
  let cancelledSessions = 0
  let booked = 0
  let attended = 0
  let noShow = 0
  let seats = 0
  for (const s of stats) {
    if (s.status === 'cancelled') {
      cancelledSessions++
      continue
    }
    booked += s.booked
    attended += s.attended
    noShow += s.noShow
    seats += s.capacity
  }
  const marked = attended + noShow
  return {
    sessions: stats.length,
    cancelledSessions,
    booked,
    attended,
    noShow,
    occupancy: seats === 0 ? null : booked / seats,
    attendanceRate: marked === 0 ? null : attended / marked,
  }
}

/** Fracción → "73 %" (o "—" si no hay datos). */
export function formatPercent(fraction: number | null): string {
  return fraction === null ? '—' : `${Math.round(fraction * 100)} %`
}

/** Cambio entre un período y el anterior. `pct` es `null` cuando no hay base para comparar (anterior = 0). */
export interface Change {
  readonly current: number
  readonly previous: number
  /** Diferencia absoluta (actual − anterior). */
  readonly diff: number
  /** Variación relativa (0.25 = +25 %), o `null` si el anterior era 0: nunca se inventa un porcentaje. */
  readonly pct: number | null
  readonly direction: 'up' | 'down' | 'flat'
}

export function change(current: number, previous: number): Change {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) throw new Error('change: valores no finitos')
  const diff = current - previous
  return {
    current,
    previous,
    diff,
    pct: previous === 0 ? null : diff / previous,
    direction: diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat',
  }
}

/** Cambio de una fracción (ocupación, asistencia) en puntos porcentuales; `null` si falta alguna. */
export function pointsChange(current: number | null, previous: number | null): number | null {
  return current === null || previous === null ? null : Math.round((current - previous) * 100)
}
