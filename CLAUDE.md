# CLAUDE.md

Sistema de reservas de pilates para Bolivia, instalación a medida por estudio.

**Antes de cualquier cambio grande lee `STANDARDS.md`** (stack, arquitectura, reglas de reservas, loop de pruebas §11.5, Definition of Done §13).

Reglas clave:
- TypeScript estricto; un solo código base, la personalización va en `studios/<slug>/` (nunca forks).
- La integridad de las reservas la garantiza la base de datos (constraints), no el código.
- Toda funcionalidad pasa el loop de pruebas y `pnpm verify` (3 pasadas limpias) antes de darse por hecha.
- No inventar columnas ni APIs de proveedores: verificar contra el esquema y la documentación real.
- Textos de usuario en español (i18n); código en inglés.

Comandos (necesitan Docker en marcha para la integración):
- `pnpm verify` — typecheck → lint → unit (cobertura ≥95 % en domain) → integración (Postgres real) → concurrencia.
- `pnpm format` — Biome con autocorrección.

Estudios: `pnpm studio:new|check|setup|owner` (ver STANDARDS §4.4). Cada estudio vive en `studios/<slug>/` (config, tema, contenido, assets); `dataStatus: example` no se despliega a producción.

Estado: Fases 0–3 completas (dominio de reservas, configuración por estudio, autenticación con contraseña + verificación de correo + roles y permisos). Siguiente: Fase 4, `apps/web` (Next.js) con el flujo de reserva.

Correo: SMTP propio (`createNotifier(env, branding)`), variables en `.env.example`; en producción sin SMTP la app no arranca.

Registro: la cuenta nace SOLO al verificar el código del correo (registro pendiente). Códigos de 8 dígitos con presupuestos de fallos por email e IP (ADR-0003); la capa web debe pasar `ClientInfo.ip`.

Seguridad: toda operación recibe un `actor` y verifica permisos (`requireAccess`/`requirePermission`) ANTES de tocar datos. Auth: ADR-0003. Los tests se tipan también (`tsc -p tsconfig.tests.json`).

Regla de locks: **cliente → reserva** (ADR-0002). Migraciones: SQL a mano en `packages/db/migrations`.

## Web y entorno local
- `apps/web` (Next.js, App Router): una instalación = un estudio; su marca, textos y configuración entran en build por el alias `@studio` (→ `studios/<STUDIO_SLUG>`). Las páginas son dinámicas: el build no necesita base de datos.
- Entorno local: `pnpm local:up`, `pnpm local:seed`, `pnpm dev` (guía: `docs/probar-en-local.md`). `.env.local` nunca se commitea.
- Cookie de sesión HttpOnly + SameSite=Lax (`__Host-` y Secure en producción). Los errores se muestran por CÓDIGO de dominio traducido (`apps/web/src/lib/messages.ts`); un error que no sea de dominio nunca muestra su texto.
- E2E (`pnpm test:e2e`): cada test crea sus propios usuarios y clases (`e2e/db.ts`); no comparten estado ni chocan con los límites de intentos.
- Acceso: **correo + contraseña** (`login`). El código por correo solo verifica el correo al registrarse (`completeRegistration`) y permite crear/restablecer la contraseña (`resetPassword`). La contraseña nunca va en una URL, log ni error. Detalle y ataques cubiertos: ADR-0003.
- Cobros manuales: `recordManualPayment` / `voidPayment` (`packages/api/src/payments.ts`, ADR-0004). El precio y los créditos salen de la configuración del estudio en el servidor, nunca del navegador; el id del cliente (no su correo) va en la URL.
- Asistencia: `markAttendance` (`attendance:mark`: coach, recepción, admin, owner) solo desde la hora de inicio; asistió y no vino consumen igual el crédito. `attended ⇄ no_show` se pueden corregir entre sí (único movimiento permitido desde esos estados); queda quién y cuándo marcó. Bloquea solo la reserva (sin ciclo con cancelar).
- Horarios: se definen en hora LOCAL del estudio. `retireTemplate` desactiva el horario y cancela solo las clases futuras SIN reservas (las que tienen reservas se conservan y se informa); cambiar la hora de un horario = retirar + crear uno nuevo (nunca se mueven reservas en silencio). `localInstant` convierte fecha+hora local a UTC (clases sueltas).
- Clientes: `searchCustomers`, `getCreditStatement`, `adjustCredits` (`packages/api/src/customers.ts`). El ajuste manual es solo admin/owner, con motivo, FIFO al quitar, nunca saldo negativo; la búsqueda escapa los comodines de LIKE.
- Reportes: `getReport` (`report:view`, admin/owner) por días LOCALES del estudio (límite superior exclusivo); ingresos = pagos NO anulados; ocupación/asistencia vía `summarizeSessions` (domain, puro): clases canceladas aparte y `null` (no 0 %) cuando no hay datos.
- Confirmación de reservas por WhatsApp (ADR-0005): enlace wa.me con el mensaje ya escrito (`apps/web/src/lib/whatsapp.ts`); la reserva queda confirmada al instante y el WhatsApp es solo un aviso al estudio. Número en `content.contact.whatsapp`. El correo solo envía códigos (verificación/recuperación); la bandeja de salida de correos NO está en `main` (rama `feat/correos`).
- Página principal (ADR-0006): `/` es una landing informativa (`components/landing.tsx`, `lib/week.ts`). El contenido sale de `content.es.json` → `landing` (opcional, validado) y las fotos de `studios/<slug>/images.ts` (`StudioImages`; las que falten = bloque oscuro). Reservar exige sesión: los invitados van a `/ingresar`. Colores solo por variables `--brand-*`; títulos con `font-display`. El E2E marca como canceladas las clases «Reformer E2E» al terminar (`e2e/teardown.ts`).
- Movimiento (ADR-0006): `app/animations.css` + `components/motion.tsx`. El HTML sale visible y las piezas se arman con `animation-timeline: view()` (plan B: `Reveal`); marca con `data-rev` (+ `style={step(i)}` para escalonar) y las clases `seccion__cab`, `tarjeta`, `pilar`, `pasos`, `minisala`. Solo opacidad y transform. Todo animación nueva necesita su versión en el bloque `prefers-reduced-motion` y su prueba en `e2e/movimiento.spec.ts`. El pie se empuja al fondo con `flex-1` en `<main>`.
- Acceso (ADR-0007): páginas propias con `AuthShell` (`components/auth-shell.tsx`), `PasswordField` y `SubmitButton`. El destino `?next=` solo admite `/clases/<uuid>` (`lib/next-path.ts`, nunca una URL libre); se arrastra por ingresar y por registro → verificar; el personal siempre va a `/admin`. Estilos `auth*` en `lib/ui.tsx`. Las etiquetas de los botones («Ingresar», «Continuar», «Crear mi cuenta», «Enviarme el código») los usan los E2E.
- Reserva (ADR-0008): se hace en la portada, por pasos (`components/booking.tsx`); el estado va en la URL `/?dia=&clase=&camilla=&reservada=&e=#reservar` (`lib/booking-url.ts`, valores validados). `/clases` y `/clases/<id>` solo redirigen. En E2E usa `reserveClass(page, id)` (helpers). Los textos «Elegir Camilla N», «Confirmar reserva», «Paso N: …» (regiones) y «Tu reserva ya está confirmada» los usan las pruebas.
- Panel (ADR-0009): `/admin` es el Resumen (`getDashboard` en `packages/api/src/dashboard.ts`, widgets en `components/admin/`); la lista de clases está en `/admin/agenda`. El menú lateral sale de `admin/layout.tsx` según permisos. Los bloques que un rol no puede ver llegan como `null` desde la API. Gráficos: `Bars`/`Meter` (HTML/CSS, con tabla/`<meter>` accesibles). Los E2E usan `createClassAt` (e2e/db.ts) con títulos únicos.
