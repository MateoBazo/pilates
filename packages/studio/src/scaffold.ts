import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const slugRe = /^[a-z][a-z0-9-]{1,38}[a-z0-9]$/

/** Copia `studios/_template` a `studios/<slug>` reemplazando __SLUG__ y __NAME__. */
export function createStudio(studiosDir: string, slug: string, name: string): string {
  if (!slugRe.test(slug)) throw new Error(`slug inválido: "${slug}" (minúsculas, números y guiones, 3–40)`)
  if (name.trim().length === 0) throw new Error('el nombre no puede estar vacío')
  const template = join(studiosDir, '_template')
  const target = join(studiosDir, slug)
  if (existsSync(target)) throw new Error(`ya existe el estudio "${slug}"`)
  cpSync(template, target, { recursive: true })
  replaceInTree(target, { __SLUG__: slug, __NAME__: name.replaceAll('"', '\\"') })
  return target
}

function replaceInTree(dir: string, vars: Record<string, string>): void {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) {
      replaceInTree(p, vars)
    } else if (/\.(ts|json|css|md)$/.test(entry)) {
      let text = readFileSync(p, 'utf8')
      for (const [k, v] of Object.entries(vars)) text = text.replaceAll(k, v)
      writeFileSync(p, text)
    }
  }
}
