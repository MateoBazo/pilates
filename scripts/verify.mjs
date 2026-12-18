/**
 * `pnpm verify` — el único comando de la verdad (STANDARDS §11.5).
 * Corre las etapas en orden y se detiene en la primera que falle.
 * Si Docker no está disponible, FALLA (no se saltan las pruebas de integración en silencio).
 */
import { spawnSync } from 'node:child_process'

const etapas = [
  ['typecheck', 'pnpm', ['typecheck']],
  ['lint', 'pnpm', ['lint']],
  ['unit', 'pnpm', ['test:unit']],
  ['integración', 'pnpm', ['test:integration']],
  ['concurrencia', 'pnpm', ['test:concurrency']],
  ['estudios', 'pnpm', ['test:studios']],
  // Pendientes por fase: build y e2e (fase 3+)
]

for (const [nombre, cmd, args] of etapas) {
  console.log(`\n▶ ${nombre}`)
  const r = spawnSync(cmd, args, { stdio: 'inherit' })
  if (r.status !== 0) {
    console.error(`\n✖ verify FALLÓ en la etapa: ${nombre}`)
    process.exit(r.status ?? 1)
  }
}
console.log('\n✔ verify OK')
