/**
 * `pnpm verify` — el único comando de la verdad (STANDARDS §11.5).
 * Corre las etapas en orden y se detiene en la primera que falle.
 * Si Docker no está disponible, FALLA (no se saltan las pruebas de integración en silencio).
 */
import { spawnSync } from 'node:child_process'

const etapas = [
  ['typecheck', 'pnpm', ['typecheck']],
  ['typecheck web', 'pnpm', ['--filter', '@pilates/web', 'typecheck']],
  ['lint', 'pnpm', ['lint']],
  ['unit', 'pnpm', ['test:unit']],
  ['integración', 'pnpm', ['test:integration']],
  ['concurrencia', 'pnpm', ['test:concurrency']],
  ['estudios', 'pnpm', ['test:studios']],
  // El build no necesita base de datos ni secretos (las páginas son dinámicas).
  ['build web', 'pnpm', ['build:web']],
  // Los E2E (pnpm test:e2e) necesitan el entorno local arriba (pnpm local:up && pnpm local:seed): corren en CI
  // como paso aparte y a mano antes de mergear; verify no los incluye para no exigir Docker Compose a cada commit.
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
