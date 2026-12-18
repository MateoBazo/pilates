import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { listStudioSlugs, loadAllStudios, loadStudio } from './loader'
import { createStudio } from './scaffold'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const studiosDir = join(repoRoot, 'studios')

describe('estudios reales del repositorio (STANDARDS §4.4.5)', () => {
  it('hay al menos un estudio y TODOS validan', async () => {
    expect(listStudioSlugs(studiosDir).length).toBeGreaterThan(0)
    const all = await loadAllStudios(studiosDir)
    for (const s of all) expect(s.config.slug).toBe(s.slug)
  })

  it('PilatesBO tiene las 10 camillas confirmadas y es un estudio con datos de ejemplo', async () => {
    const s = await loadStudio(studiosDir, 'pilates-bo')
    expect(s.config.room.reformers).toBe(10)
    expect(s.config.dataStatus).toBe('example')
    expect(s.config.timezone).toBe('America/La_Paz')
  })

  it('la plantilla produce un estudio válido al instanciarse (alta de estudio nuevo)', async () => {
    // Dentro del repo para que `@pilates/studio` se resuelva; se borra al terminar.
    const tmp = mkdtempSync(join(repoRoot, '.tmp-studios-'))
    try {
      const { cpSync } = await import('node:fs')
      cpSync(join(studiosDir, '_template'), join(tmp, '_template'), { recursive: true })
      createStudio(tmp, 'estudio-nuevo', 'Estudio "Nuevo"')
      const s = await loadStudio(tmp, 'estudio-nuevo')
      expect(s.config.name).toBe('Estudio "Nuevo"')
      expect(s.content.hero.title).toBe('Estudio "Nuevo"')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
