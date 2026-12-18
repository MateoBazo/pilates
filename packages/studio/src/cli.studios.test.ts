import { spawnSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

/** Ejecuta el CLI real (`scripts/studio.ts`), no una copia: así se detectan dependencias faltantes. */
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const run = (...args: string[]) =>
  spawnSync('pnpm', ['exec', 'tsx', 'scripts/studio.ts', ...args], { cwd: repoRoot, encoding: 'utf8' })
const created = join(repoRoot, 'studios', 'zz-cli-test')

afterEach(() => rmSync(created, { recursive: true, force: true }))

describe('CLI de estudios', () => {
  it('check valida todos los estudios y lista PilatesBO', () => {
    const r = run('check')
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('pilates-bo: 10 camillas')
  })

  it('new crea un estudio válido desde la plantilla; check lo acepta; no se puede crear dos veces', () => {
    const n = run('new', 'zz-cli-test', 'Estudio de Prueba')
    expect(n.status).toBe(0)
    expect(existsSync(join(created, 'studio.config.ts'))).toBe(true)
    expect(run('check', 'zz-cli-test').status).toBe(0)
    const again = run('new', 'zz-cli-test', 'Otra vez')
    expect(again.status).toBe(1)
    expect(again.stderr).toContain('ya existe')
  })

  it('falla con código 1 y un mensaje claro ante un estudio inexistente o comandos mal usados', () => {
    const missing = run('check', 'no-existe')
    expect(missing.status).toBe(1)
    expect(missing.stderr).toContain('falta studio.config.ts')
    expect(run('new').status).toBe(1)
    expect(run('setup', 'pilates-bo').stderr).toContain('DATABASE_URL')
    expect(run('owner', 'a@b.com', 'Ana').stderr).toContain('DATABASE_URL')
    expect(run('owner').status).toBe(1)
    expect(run('inventado').status).toBe(1)
  })
})
