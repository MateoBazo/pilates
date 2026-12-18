/**
 * Herramientas de instalación por estudio (STANDARDS §4.5).
 *   pnpm studio:new <slug> "<Nombre>"     crea studios/<slug> desde la plantilla
 *   pnpm studio:check [slug]              valida la configuración (todos si no se indica)
 *   pnpm studio:setup <slug> [--production]  migra la DB (DATABASE_URL) y siembra las camillas
 *   pnpm studio:owner <email> "<Nombre>"   crea al primer owner de la instalación (DATABASE_URL)
 */
import { bootstrapOwner } from '@pilates/api'
import { connect, installResources, migrate } from '@pilates/db'
import {
  assertDeployable,
  createStudio,
  listStudioSlugs,
  loadStudio,
  resourcesFromConfig,
  StudioConfigError,
} from '@pilates/studio'

const studiosDir = new URL('../studios', import.meta.url).pathname
const [command, ...args] = process.argv.slice(2)

async function main(): Promise<void> {
  if (command === 'new') {
    const [slug, name] = args
    if (!slug || !name) throw new Error('uso: pnpm studio:new <slug> "<Nombre>"')
    const dir = createStudio(studiosDir, slug, name)
    console.log(
      `✔ creado ${dir}\n  Edita studio.config.ts, theme.css y content.es.json, y corre: pnpm studio:check ${slug}`,
    )
  } else if (command === 'check') {
    const slugs = args[0] ? [args[0]] : listStudioSlugs(studiosDir)
    for (const slug of slugs) {
      const s = await loadStudio(studiosDir, slug)
      console.log(
        `✔ ${slug}: ${s.config.room.reformers} camillas, ${s.config.packages.length} paquetes [${s.config.dataStatus}]`,
      )
    }
  } else if (command === 'setup') {
    const slug = args[0]
    if (!slug) throw new Error('uso: pnpm studio:setup <slug> [--production]')
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('falta la variable de entorno DATABASE_URL')
    const studio = await loadStudio(studiosDir, slug)
    if (args.includes('--production')) assertDeployable(studio)
    const sql = connect(url, 2)
    try {
      const applied = await migrate(sql)
      const created = await installResources(sql, resourcesFromConfig(studio.config))
      console.log(`✔ ${slug}: ${applied.length} migraciones aplicadas, ${created} camillas creadas`)
    } finally {
      await sql.end()
    }
  } else if (command === 'owner') {
    const [email, fullName] = args
    if (!email || !fullName) throw new Error('uso: pnpm studio:owner <email> "<Nombre>"')
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('falta la variable de entorno DATABASE_URL')
    const sql = connect(url, 2)
    try {
      await migrate(sql)
      await bootstrapOwner({ sql }, { email, fullName })
      console.log(
        `✔ owner creado: ${email}.\n  Para definir su contraseña debe entrar a /recuperar en la web: recibe un código en ese correo y elige la contraseña.`,
      )
    } finally {
      await sql.end()
    }
  } else {
    throw new Error('comandos: new | check | setup | owner')
  }
}

main().catch((e: unknown) => {
  console.error(
    e instanceof StudioConfigError ? `✖ ${e.message}` : `✖ ${e instanceof Error ? e.message : String(e)}`,
  )
  process.exit(1)
})
