import { getSchedule } from '@pilates/api'
import Link from 'next/link'
import { formatDay, formatTime } from '@/lib/format'
import { container } from '@/lib/server'
import { btn, btnGhost } from '@/lib/ui'

export const dynamic = 'force-dynamic'

export default async function Home() {
  const c = await container()
  const { config, content } = c.studio
  const now = c.clock.now()
  const next = (await getSchedule(c, { from: now, to: new Date(now.getTime() + 7 * 86_400_000) }))
    .filter((s) => s.status === 'scheduled')
    .slice(0, 4)
  return (
    <>
      <section className="py-10 sm:py-16">
        <h1 className="text-4xl font-semibold tracking-tight text-brand sm:text-6xl">{content.hero.title}</h1>
        <p className="mt-4 max-w-xl text-lg text-ink/70">{content.hero.subtitle}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/clases" className={btn}>
            Ver clases y reservar
          </Link>
          <Link href="/registro" className={btnGhost}>
            Crear mi cuenta
          </Link>
        </div>
      </section>

      <section aria-labelledby="proximas" className="mt-6">
        <h2 id="proximas" className="text-xl font-semibold">
          Próximas clases
        </h2>
        {next.length === 0 ? (
          <p className="mt-3 text-ink/60">Pronto publicaremos nuevos horarios.</p>
        ) : (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {next.map((s) => (
              <li key={s.id}>
                <Link
                  href={`/clases/${s.id}`}
                  className="flex items-center justify-between rounded-xl border border-ink/10 bg-white p-4 transition-colors hover:border-brand/40"
                >
                  <span>
                    <span className="block font-medium">{s.title}</span>
                    <span className="text-sm text-ink/60">
                      {formatDay(s.startsAt, config.timezone)} · {formatTime(s.startsAt, config.timezone)}
                    </span>
                  </span>
                  <span className={`text-sm ${s.available === 0 ? 'text-red-700' : 'text-brand'}`}>
                    {s.available === 0 ? 'Completa' : `${s.available} lugares`}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-14 grid gap-8 sm:grid-cols-2">
        <div>
          <h2 className="text-xl font-semibold">Paquetes</h2>
          <ul className="mt-3 divide-y divide-ink/10 rounded-xl border border-ink/10 bg-white">
            {config.packages.map((p) => (
              <li key={p.id} className="flex items-center justify-between px-4 py-3">
                <span>
                  {p.name}
                  <span className="block text-xs text-ink/50">Vale {p.validityDays} días</span>
                </span>
                <span className="font-medium">{`Bs ${p.priceCents / 100}`}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-ink/60">
            Pagas en recepción (efectivo, transferencia o QR) y te cargamos los créditos.
          </p>
        </div>
        <div>
          <h2 className="text-xl font-semibold">Sobre nosotros</h2>
          <p className="mt-3 text-ink/70">{content.about}</p>
          <p className="mt-3 text-sm text-ink/60">
            {content.contact.address}
            <br />
            Tel. {content.contact.phone}
          </p>
        </div>
      </section>
    </>
  )
}
