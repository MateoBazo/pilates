import { getSchedule } from '@pilates/api'
import { studioContentSchema } from '@pilates/studio'
import images from '@studio/images'
import {
  Band,
  ClassTypes,
  Coaches,
  Contact,
  Faq,
  Hero,
  HowToBook,
  Manifesto,
  Moment,
  Packages,
  Pillars,
  Schedule,
} from '@/components/landing'
import { Reveal } from '@/components/motion'
import { container, currentActor } from '@/lib/server'
import { weekDays } from '@/lib/week'
import { whatsappLink } from '@/lib/whatsapp'

export const dynamic = 'force-dynamic'

/** Página principal: información del estudio y los horarios de la semana. Reservar exige tener sesión. */
export default async function Home() {
  const c = await container()
  const actor = await currentActor()
  const { config } = c.studio
  const content = studioContentSchema.parse(c.studio.content)
  const { landing, contact, social } = content
  const now = c.clock.now()

  const sessions = (await getSchedule(c, { from: now, to: new Date(now.getTime() + 8 * 86_400_000) })).filter(
    (s) => s.status === 'scheduled',
  )
  const days = weekDays(now, config.timezone, sessions)
  const thisWeek = days.reduce((n, d) => n + d.sessions.length, 0)

  const facts = [
    `${config.room.reformers} camillas`,
    ...(thisWeek > 0 ? [`${thisWeek} clases esta semana`] : []),
    'Reserva online',
  ]
  const packages = config.packages.filter((p) => p.active !== false)

  return (
    <>
      <Reveal />
      <Hero name={config.name} landing={landing} img={images} facts={facts} />
      <Schedule
        days={days}
        timezone={config.timezone}
        signedIn={actor !== null}
        isCustomer={actor?.role === 'customer'}
      />
      <Manifesto landing={landing} img={images} />
      <Pillars landing={landing} img={images} />
      <ClassTypes landing={landing} />
      <HowToBook landing={landing} reformers={config.room.reformers} />
      <Band text={landing.band} />
      <Coaches landing={landing} />
      <Moment img={images} />
      <Packages packages={packages} />
      <Faq landing={landing} />
      <Contact
        address={contact.address}
        schedule={contact.schedule}
        phone={contact.phone}
        whatsappHref={whatsappLink(contact.whatsapp, `Hola ${config.name}, quisiera más información.`)}
        instagram={social.instagram}
        mapUrl={landing.mapUrl}
      />
    </>
  )
}
