import '@studio/theme.css'
import './globals.css'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { MainShell } from '@/components/main-shell'
import { SiteFooter } from '@/components/site-footer'
import { SiteHeader } from '@/components/site-header'
import { container, currentActor } from '@/lib/server'

export const dynamic = 'force-dynamic'

export async function generateMetadata(): Promise<Metadata> {
  const { studio } = await container()
  return {
    title: { default: studio.config.name, template: `%s · ${studio.config.name}` },
    description: studio.content.hero.subtitle,
  }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { studio } = await container()
  const actor = await currentActor()
  const { contact, social, landing } = studio.content as {
    contact: { address: string; phone: string; whatsapp: string; schedule: string }
    social: { instagram?: string }
    landing?: { mapUrl?: string }
  }
  return (
    <html lang="es">
      <body className="flex min-h-screen flex-col font-sans antialiased">
        <SiteHeader name={studio.config.name} role={actor?.role ?? null} />
        <MainShell>{children}</MainShell>
        <SiteFooter
          name={studio.config.name}
          address={contact.address}
          phone={contact.phone}
          whatsapp={contact.whatsapp}
          schedule={contact.schedule}
          instagram={social.instagram}
          mapUrl={landing?.mapUrl}
          example={studio.config.dataStatus === 'example'}
        />
      </body>
    </html>
  )
}
