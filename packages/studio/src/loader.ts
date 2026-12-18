import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  requiredThemeVariables,
  type StudioConfig,
  type StudioContent,
  studioConfigSchema,
  studioContentSchema,
} from './schema'

export interface LoadedStudio {
  slug: string
  dir: string
  config: StudioConfig
  content: StudioContent
  themeCss: string
}

/** Carpetas de estudios reales: las que empiezan con `_` (p. ej. `_template`) no cuentan. */
export function listStudioSlugs(studiosDir: string): string[] {
  return readdirSync(studiosDir)
    .filter((n) => !n.startsWith('_') && !n.startsWith('.') && statSync(join(studiosDir, n)).isDirectory())
    .sort()
}

export class StudioConfigError extends Error {
  constructor(
    readonly slug: string,
    message: string,
  ) {
    super(`[estudio "${slug}"] ${message}`)
    this.name = 'StudioConfigError'
  }
}

/** Carga y valida TODO lo que compone un estudio. Falla con un mensaje que dice qué arreglar. */
export async function loadStudio(studiosDir: string, slug: string): Promise<LoadedStudio> {
  const dir = join(studiosDir, slug)
  const fail = (msg: string): never => {
    throw new StudioConfigError(slug, msg)
  }

  const configPath = join(dir, 'studio.config.ts')
  if (!existsSync(configPath)) fail('falta studio.config.ts')
  const mod = (await import(pathToFileURL(configPath).href)) as { default?: unknown }
  const parsed = studioConfigSchema.safeParse(mod.default)
  if (!parsed.success) {
    fail(
      `studio.config.ts inválido:\n${parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n')}`,
    )
  }
  const config = (parsed as { data: StudioConfig }).data
  if (config.slug !== slug) fail(`el slug "${config.slug}" no coincide con la carpeta "${slug}"`)

  const contentPath = join(dir, 'content.es.json')
  if (!existsSync(contentPath)) fail('falta content.es.json')
  let rawContent: unknown
  try {
    rawContent = JSON.parse(readFileSync(contentPath, 'utf8'))
  } catch {
    return fail('content.es.json no es JSON válido')
  }
  const content = studioContentSchema.safeParse(rawContent)
  if (!content.success) {
    fail(
      `content.es.json inválido:\n${content.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n')}`,
    )
  }

  const themePath = join(dir, 'theme.css')
  if (!existsSync(themePath)) fail('falta theme.css')
  const themeCss = readFileSync(themePath, 'utf8')
  const missing = requiredThemeVariables.filter((v) => !new RegExp(`${v}\\s*:\\s*[^;]+;`).test(themeCss))
  if (missing.length > 0) fail(`theme.css no define: ${missing.join(', ')}`)

  if (!existsSync(join(dir, 'assets'))) fail('falta la carpeta assets/')

  return { slug, dir, config, content: (content as { data: StudioContent }).data, themeCss }
}

export async function loadAllStudios(studiosDir: string): Promise<LoadedStudio[]> {
  return Promise.all(listStudioSlugs(studiosDir).map((slug) => loadStudio(studiosDir, slug)))
}

/** Los estudios con datos de ejemplo no pueden instalarse en producción. */
export function assertDeployable(studio: LoadedStudio): void {
  if (studio.config.dataStatus !== 'confirmed') {
    throw new StudioConfigError(
      studio.slug,
      'dataStatus es "example": confirma horarios, precios y políticas con el estudio antes de desplegar a producción',
    )
  }
}
