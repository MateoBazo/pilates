import { getTemplates } from '@pilates/api'
import { can } from '@pilates/domain'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { container, currentActor } from '@/lib/server'
import { btn, input, Notice } from '@/lib/ui'
import {
  createSessionAction,
  createTemplateAction,
  generateClassesAction,
  reactivateTemplateAction,
  retireTemplateAction,
} from '../../actions'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Horarios' }

const DAYS = ['', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
const num = (v: string | undefined) => (v && /^\d{1,4}$/.test(v) ? Number(v) : 0)

export default async function Horarios({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; e?: string; n?: string; k?: string }>
}) {
  const { ok, e, n, k } = await searchParams
  const actor = await currentActor()
  if (!actor) redirect('/ingresar')
  if (!can(actor.role, 'class:manage')) redirect(actor.role === 'customer' ? '/mis-reservas' : '/admin')
  const app = await container()
  const templates = await getTemplates({ sql: app.sql }, actor)
  const classTypes = app.studio.config.classTypes
  const field = 'mt-1 block text-sm font-medium'

  const info =
    ok === 'template-created'
      ? 'Horario creado. Toca «Generar clases» para que aparezcan en la agenda.'
      : ok === 'template-reactivated'
        ? 'Horario reactivado. Toca «Generar clases» para crear las próximas.'
        : ok === 'session-created'
          ? 'Clase creada.'
          : ok === 'generated'
            ? `Listo: ${num(n)} clases nuevas en las próximas 4 semanas.`
            : ok === 'template-retired'
              ? `Horario retirado. Se cancelaron ${num(n)} clases futuras sin reservas.${
                  num(k) > 0
                    ? ` ${num(k)} ya tienen reservas y siguen en pie: cancélalas una a una desde el panel si hace falta (se devuelven los créditos).`
                    : ''
                }`
              : null

  const timeFields = (idp: string) => (
    <>
      <div>
        <label htmlFor={`${idp}-ct`} className={field}>
          Tipo de clase
        </label>
        <select id={`${idp}-ct`} name="classTypeId" className={input}>
          {classTypes.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${idp}-title`} className={field}>
          Nombre
        </label>
        <input
          id={`${idp}-title`}
          name="title"
          required
          maxLength={120}
          defaultValue="Reformer"
          className={input}
        />
      </div>
      <div>
        <label htmlFor={`${idp}-time`} className={field}>
          Hora de inicio
        </label>
        <input id={`${idp}-time`} name="startTime" type="time" required className={input} />
      </div>
      <div>
        <label htmlFor={`${idp}-dur`} className={field}>
          Duración (minutos)
        </label>
        <input
          id={`${idp}-dur`}
          name="durationMinutes"
          type="number"
          required
          min={10}
          max={180}
          defaultValue={50}
          className={input}
        />
      </div>
    </>
  )

  return (
    <>
      <Link href="/admin" className="text-sm text-brand">
        ← Panel
      </Link>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-brand">Horarios y clases</h1>
      <p className="mt-2 text-ink/70">
        Las horas son del estudio ({app.studio.config.timezone}). Para cambiar la hora de un horario: retíralo
        y crea uno nuevo.
      </p>
      <div className="mt-6">
        <Notice error={e} />
        {info && (
          <p
            role="status"
            className="mb-6 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
          >
            {info}
          </p>
        )}
      </div>

      <section>
        <h2 className="text-xl font-semibold">Horarios semanales</h2>
        {templates.length === 0 ? (
          <p className="mt-3 text-ink/60">Todavía no hay horarios.</p>
        ) : (
          <ul className="mt-3 divide-y divide-ink/10 rounded-xl border border-ink/10 bg-white">
            {templates.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className={t.active ? '' : 'text-ink/40 line-through'}>
                  <strong>{DAYS[t.weekday]}</strong> {t.startTime} · {t.title} · {t.durationMinutes} min
                </span>
                {t.active ? (
                  <form action={retireTemplateAction}>
                    <input type="hidden" name="templateId" value={t.id} />
                    <button
                      type="submit"
                      className="min-h-9 rounded-lg border border-red-300 px-3 text-red-800"
                    >
                      Retirar
                    </button>
                  </form>
                ) : (
                  <form action={reactivateTemplateAction}>
                    <input type="hidden" name="templateId" value={t.id} />
                    <button
                      type="submit"
                      className="min-h-9 rounded-lg border border-brand/30 px-3 text-brand"
                    >
                      Reactivar
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}

        <form action={generateClassesAction} className="mt-4">
          <button type="submit" className={btn}>
            Generar clases de las próximas 4 semanas
          </button>
        </form>
      </section>

      <section className="mt-10">
        <h2 className="text-xl font-semibold">Nuevo horario semanal</h2>
        <form action={createTemplateAction} className="mt-3 grid max-w-xl gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="t-day" className={field}>
              Día
            </label>
            <select id="t-day" name="weekday" className={input}>
              {DAYS.slice(1).map((d, i) => (
                <option key={d} value={i + 1}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          {timeFields('t')}
          <button type="submit" className={`sm:col-span-2 ${btn}`}>
            Crear horario
          </button>
        </form>
      </section>

      <section className="mt-10">
        <h2 className="text-xl font-semibold">Clase suelta</h2>
        <p className="mt-1 text-sm text-ink/60">Una clase única, fuera de los horarios semanales.</p>
        <form action={createSessionAction} className="mt-3 grid max-w-xl gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="s-date" className={field}>
              Fecha
            </label>
            <input id="s-date" name="date" type="date" required className={input} />
          </div>
          {timeFields('s')}
          <button type="submit" className={`sm:col-span-2 ${btn}`}>
            Crear clase
          </button>
        </form>
      </section>
    </>
  )
}
