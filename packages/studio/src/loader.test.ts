import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assertDeployable, listStudioSlugs, loadAllStudios, loadStudio, StudioConfigError } from './loader'

// Configuración sin imports: estos estudios temporales viven fuera del repo.
const goodConfig = (slug: string, status = 'example') => `export default {
  slug: '${slug}', name: 'X', dataStatus: '${status}', timezone: 'America/La_Paz', currency: 'BOB',
  room: { reformers: 4 },
  policies: { freeCancelHoursBefore: 6, maxAdvanceBookingDays: 14, maxBookingsPerWeek: null },
  packages: [{ id: 'p', name: 'P', credits: 1, priceCents: 100, validityDays: 10 }],
  classTypes: [{ id: 'c', name: 'C', durationMinutes: 50 }],
  coaches: [], modules: {}, payments: { manualMethods: ['cash'] },
}`
const goodContent = JSON.stringify({
  hero: { title: 'T', subtitle: 'S' },
  contact: { address: 'A', phone: '1', whatsapp: '+59170000000', schedule: 'S' },
})
const goodTheme = ':root{--brand-primary:#111;--brand-secondary:#222;--brand-bg:#fff;--brand-text:#000;}'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'studios-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function studio(
  slug: string,
  over: { config?: string | null; content?: string | null; theme?: string | null; assets?: boolean } = {},
) {
  const dir = join(root, slug)
  mkdirSync(dir, { recursive: true })
  const w = (file: string, v: string | null | undefined, def: string) => {
    if (v !== null) writeFileSync(join(dir, file), v ?? def)
  }
  w('studio.config.ts', over.config, goodConfig(slug))
  w('content.es.json', over.content, goodContent)
  w('theme.css', over.theme, goodTheme)
  if (over.assets !== false) mkdirSync(join(dir, 'assets'))
}

const failure = async (slug: string): Promise<string> => {
  try {
    await loadStudio(root, slug)
  } catch (e) {
    expect(e).toBeInstanceOf(StudioConfigError)
    return (e as Error).message
  }
  throw new Error('debía fallar')
}

describe('loadStudio', () => {
  it('carga un estudio completo', async () => {
    studio('uno-ok')
    const s = await loadStudio(root, 'uno-ok')
    expect(s.config.room.reformers).toBe(4)
    expect(s.content.hero.title).toBe('T')
    expect(s.themeCss).toContain('--brand-primary')
  })

  it('listStudioSlugs ignora _plantillas, ocultos y archivos sueltos', () => {
    studio('b-estudio')
    studio('a-estudio')
    studio('_template')
    mkdirSync(join(root, '.oculto'))
    writeFileSync(join(root, 'README.md'), 'x')
    expect(listStudioSlugs(root)).toEqual(['a-estudio', 'b-estudio'])
  })

  it('loadAllStudios carga todos', async () => {
    studio('aaa')
    studio('bbb')
    expect((await loadAllStudios(root)).map((s) => s.slug)).toEqual(['aaa', 'bbb'])
  })

  it('falta studio.config.ts', async () => {
    studio('sin-config', { config: null })
    expect(await failure('sin-config')).toContain('falta studio.config.ts')
  })

  it('configuración inválida: el mensaje dice qué campo arreglar', async () => {
    studio('mala', { config: goodConfig('mala').replace("'America/La_Paz'", "'Marte/Olimpo'") })
    const msg = await failure('mala')
    expect(msg).toContain('[estudio "mala"]')
    expect(msg).toContain('timezone')
  })

  it('el slug de la config debe coincidir con la carpeta', async () => {
    studio('carpeta-a', { config: goodConfig('otro-slug') })
    expect(await failure('carpeta-a')).toContain('no coincide con la carpeta')
  })

  it('falta content.es.json, JSON roto y contenido inválido', async () => {
    studio('sin-contenido', { content: null })
    expect(await failure('sin-contenido')).toContain('falta content.es.json')
    studio('json-roto', { content: '{no es json' })
    expect(await failure('json-roto')).toContain('no es JSON válido')
    studio('contenido-malo', { content: JSON.stringify({ hero: { title: '', subtitle: '' } }) })
    expect(await failure('contenido-malo')).toContain('content.es.json inválido')
  })

  it('falta theme.css o le faltan variables de marca', async () => {
    studio('sin-tema', { theme: null })
    expect(await failure('sin-tema')).toContain('falta theme.css')
    studio('tema-pobre', { theme: ':root{--brand-primary:#111;}' })
    expect(await failure('tema-pobre')).toMatch(/--brand-secondary.*--brand-bg.*--brand-text/)
  })

  it('falta la carpeta assets/', async () => {
    studio('sin-assets', { assets: false })
    expect(await failure('sin-assets')).toContain('assets/')
  })
})

describe('assertDeployable', () => {
  it('bloquea estudios con datos de ejemplo y deja pasar los confirmados', async () => {
    studio('ejemplo')
    studio('confirmado', { config: goodConfig('confirmado', 'confirmed') })
    const ejemplo = await loadStudio(root, 'ejemplo')
    const confirmado = await loadStudio(root, 'confirmado')
    expect(() => assertDeployable(ejemplo)).toThrow(/example/)
    expect(() => assertDeployable(confirmado)).not.toThrow()
  })
})
