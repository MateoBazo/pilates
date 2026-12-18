import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createStudio } from './scaffold'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'scaffold-'))
  mkdirSync(join(root, '_template', 'assets'), { recursive: true })
  writeFileSync(join(root, '_template', 'studio.config.ts'), "slug: '__SLUG__', name: '__NAME__'")
  writeFileSync(
    join(root, '_template', 'assets', 'logo.txt'),
    '__SLUG__ no se reemplaza en archivos no soportados? sí: .txt no',
  )
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('createStudio', () => {
  it('copia la plantilla y reemplaza slug y nombre', () => {
    const dir = createStudio(root, 'core-40', 'Core 40')
    expect(readFileSync(join(dir, 'studio.config.ts'), 'utf8')).toBe("slug: 'core-40', name: 'Core 40'")
    expect(existsSync(join(dir, 'assets'))).toBe(true)
  })

  it('no toca archivos binarios o de otro tipo', () => {
    const dir = createStudio(root, 'core-40', 'Core 40')
    expect(readFileSync(join(dir, 'assets', 'logo.txt'), 'utf8')).toContain('__SLUG__')
  })

  it('escapa las comillas del nombre para no romper el TypeScript generado', () => {
    const dir = createStudio(root, 'core-40', 'Core "40"')
    expect(readFileSync(join(dir, 'studio.config.ts'), 'utf8')).toContain('Core \\"40\\"')
  })

  it('rechaza slug inválido, nombre vacío y estudio ya existente', () => {
    expect(() => createStudio(root, 'Mal Slug', 'X')).toThrow(/slug inválido/)
    expect(() => createStudio(root, 'ok-slug', '   ')).toThrow(/nombre/)
    createStudio(root, 'ok-slug', 'X')
    expect(() => createStudio(root, 'ok-slug', 'X')).toThrow(/ya existe/)
  })
})
