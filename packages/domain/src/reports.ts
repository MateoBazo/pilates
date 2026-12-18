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
