import Link from 'next/link'
import { whatsappLink } from '@/lib/whatsapp'
import { Bolt } from './bolt'

interface Props {
  name: string
  address: string
  phone: string
  whatsapp: string
  schedule: string
  instagram?: string | undefined
  mapUrl?: string | undefined
  example: boolean
}

export function SiteFooter({ name, address, phone, whatsapp, schedule, instagram, mapUrl, example }: Props) {
  const a = 'underline-offset-4 hover:underline'
  return (
    <footer className="on-dark bg-brand text-white/80">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="flex items-center gap-1.5 font-display text-2xl font-black uppercase tracking-tight text-white">
            {name}
            <Bolt className="h-5 w-5 text-accent" />
          </p>
          <p className="mt-3 max-w-[22ch] text-sm">Pilates reformer en camillas.</p>
        </div>
        <div className="text-sm">
          <p className="mb-3 text-xs font-bold uppercase tracking-[.16em] text-white">El estudio</p>
          <p>{address}</p>
          {mapUrl && (
            <p className="mt-1">
              <a className={a} href={mapUrl} target="_blank" rel="noopener noreferrer">
                Cómo llegar ↗
              </a>
            </p>
          )}
          <p className="mt-3">{schedule}</p>
        </div>
        <div className="text-sm">
          <p className="mb-3 text-xs font-bold uppercase tracking-[.16em] text-white">Hablemos</p>
          <p>
            <a className={a} href={`tel:${phone.replace(/[^\d+]/g, '')}`}>
              {phone}
            </a>
          </p>
          <p className="mt-1">
            <a
              className={a}
              href={whatsappLink(whatsapp, `Hola ${name}, quisiera más información.`)}
              target="_blank"
              rel="noopener noreferrer"
            >
              WhatsApp ↗
            </a>
          </p>
          {instagram && (
            <p className="mt-1">
              <a
                className={a}
                href={`https://www.instagram.com/${encodeURIComponent(instagram)}/`}
                target="_blank"
                rel="noopener noreferrer"
              >
                @{instagram} ↗
              </a>
            </p>
          )}
        </div>
        <div className="text-sm">
          <p className="mb-3 text-xs font-bold uppercase tracking-[.16em] text-white">Reservas</p>
          <p>
            <Link className={a} href="/#horarios">
              Ver horarios
            </Link>
          </p>
          <p className="mt-1">
            <Link className={a} href="/ingresar">
              Ingresar
            </Link>
          </p>
          <p className="mt-1">
            <Link className={a} href="/registro">
              Crear mi cuenta
            </Link>
          </p>
        </div>
      </div>
      <p className="border-t border-white/10 px-4 py-5 text-center text-xs text-white/50">
        {example ? 'Prototipo de demostración · Los datos son de ejemplo · ' : ''}
        {new Date().getFullYear()} {name}
      </p>
    </footer>
  )
}
