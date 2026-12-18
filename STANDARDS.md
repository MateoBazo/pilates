# STANDARDS.md — Sistema de reservas para estudios de pilates (Bolivia)

> Documento rector. Todo cambio (humano o de IA) debe cumplirlo.
> Si una decisión de aquí deja de servir, **se cambia este documento primero** (ver §15), no se ignora.
>
> Estado: **v0.4** — modelo comercial cambiado a **pago único** (§4.7); primer estudio: PilatesBO, 10 camillas.
> Cambios vs. v0.1/v0.2: repo definitivo `MateoBazo/pilates`; hosting a cargo del estudio **o** gestionado por nosotros; pago manual para el MVP; alcance del primer estudio (§1.1).
> Base v0.2: mercado Bolivia (BOB, `America/La_Paz`), **sin Stripe**, **no es SaaS multi-tenant**: es un producto **personalizado por estudio**, con **pago único** por estudio (ver §4.7), en **repositorio nuevo**.

---

## 1. Visión y alcance

Producto **de marca blanca, entregado a medida a cada estudio de pilates**. Cada estudio recibe **su propia instalación** (su sitio, su base de datos, su dominio, su marca) a partir de **un mismo código base**. El estudio paga un **precio único** por la implementación; soporte, actualizaciones y alojamiento gestionado son servicios **opcionales y aparte** (§4.7).

| Actor | Qué hace |
|---|---|
| **Cliente** (alumno) | Ve horarios, reserva camilla/lugar, compra paquetes, cancela/reprograma, ve su historial. |
| **Dueño / Admin** | Administra su estudio: clases, horarios, coaches, paquetes, precios, clientes, pagos, reportes. |
| **Coach / Recepción** | Ve su agenda, marca asistencia, reserva por un cliente, registra pagos en efectivo/transferencia. |
| **Nosotros (proveedor)** | Desplegamos, personalizamos, damos soporte y actualizamos cada instalación. |

**Prioridad #1: el motor de reservas.** Todo lo demás (landing, marca, reportes) se construye alrededor y nunca lo compromete.

**Fuera de alcance por ahora:** app nativa, marketplace entre estudios, cobro de nuestro precio/servicios dentro del sistema (se gestiona fuera de él), nómina, contabilidad completa.

### 1.1 Alcance del MVP (primer estudio)

Pago **manual**; sin pasarela, sin facturación electrónica, sin lista de espera ni WhatsApp automático en la primera entrega.

| Área | Incluye |
|---|---|
| **Usuarios** | Registro e ingreso de clientes (correo + contraseña; el correo se verifica con un código; teléfono obligatorio como dato). Perfil básico. Cuentas del equipo con roles `owner`, `admin`, `coach`, `front_desk`. |
| **Reservas** | Ver horario semanal → elegir clase → elegir camilla en el plano → reservar usando créditos. Cancelar dentro de la política. Historial. |
| **Paquetes y pagos** | Catálogo de paquetes. El cliente "solicita" un paquete → queda `pending` → recepción confirma el pago (efectivo/transferencia/QR del estudio, con nota o comprobante) → se acreditan los créditos. Ajuste manual de créditos con motivo. |
| **Gestión (admin)** | Clases y horarios recurrentes, cupos/camillas, coaches, ver asistentes por clase, marcar asistencia/no-show, reservar por un cliente, gestionar clientes, confirmar pagos, reporte simple (asistencia, ingresos confirmados, paquetes por vencer). |
| **Web pública** | Inicio con marca del estudio, horarios, paquetes y contacto (reutilizando el diseño del prototipo anterior como referencia). |
| **Operación** | Avisos por email; enlace "escribir por WhatsApp" prellenado (no automático). |

**Después del MVP (en este orden):** WhatsApp automático → lista de espera → pasarela QR → facturación SIAT → reportes avanzados.

---

## 2. Principios no negociables

1. **Una reserva nunca se duplica ni se pierde.** La integridad la garantiza la **base de datos**, no el código de aplicación.
2. **Un código base, muchas instalaciones.** Personalizar = **configuración y tema**, nunca ramas o forks por estudio (§4.4).
3. **Aislamiento físico entre estudios.** Cada estudio tiene su propia base de datos, secretos y despliegue. Un error en uno no puede tocar a otro.
4. **El servidor es la única autoridad.** El navegador solo muestra y pide; nunca decide precios, créditos, disponibilidad ni permisos.
5. **El dinero se maneja en enteros** (centavos de boliviano) con moneda explícita. Nunca `float`.
6. **El tiempo se guarda en UTC** y se muestra en la zona del estudio (§8).
7. **Nada sin prueba.** Una funcionalidad sin tests no está terminada (§11).
8. **Un solo lugar por regla de negocio.** Una regla duplicada es un bug latente.
9. **Cambios pequeños, reversibles, verificables.**

---

## 3. Lenguaje y stack (decisión)

### 3.1 Lenguaje: **TypeScript estricto en todo el sistema**

Un solo lenguaje para web, API y lógica permite compartir tipos y validaciones entre cliente y servidor (un cambio de esquema rompe en compilación, no en producción), reduce el equipo necesario y tiene el ecosistema más amplio. No hay necesidad de rendimiento que justifique Go/Rust/Java: el cuello de botella de un sistema de reservas es la base de datos.

- `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`.
- Prohibido `any` implícito y `// @ts-ignore` (usar `@ts-expect-error` con el porqué).
- Datos externos (formularios, webhooks, JSON) se validan con **Zod** en el borde.

### 3.2 Stack

| Capa | Elección | Motivo |
|---|---|---|
| Repo | **pnpm workspaces + Turborepo** | Un solo repo con paquetes compartidos y caché. |
| Web (cliente + admin) | **Next.js (App Router) + React 19** | SSR/SEO para la web pública, Server Actions, un solo despliegue. |
| UI | **Tailwind CSS + shadcn/ui (Radix)** | Accesible por defecto; themable por estudio con variables CSS. |
| Base de datos | **PostgreSQL** | Constraints parciales/de exclusión, transacciones fuertes, rangos de tiempo. Mejor opción para reservas. |
| Acceso a datos / migraciones | **postgres.js** + **migraciones SQL escritas a mano** (versionadas en `packages/db/migrations`). Drizzle se evaluará cuando las consultas del panel justifiquen tipado de esquema (ADR-0002). | Los constraints parciales, triggers y exclusiones no se expresan en un ORM; el SQL es la fuente de verdad. |
| Autenticación | **Propia, sin servicios externos de identidad** (decisión firme; contraseña scrypt + código de correo + sesiones opacas, ADR-0003) | Probada con Postgres real. Reemplaza los "PIN" del prototipo. |
| Pagos | Interfaz **`PaymentProvider`** con adaptadores (§9.1) | Sin Stripe; Bolivia usa QR, transferencias, efectivo y pasarelas locales. |
| Mensajería | **Email por SMTP propio** (nodemailer, tras la interfaz `Notifier`, ADR-0003); WhatsApp automático queda post-MVP | Sin servicios de terceros; el código de acceso llega por el correo del estudio. |
| Jobs en segundo plano | **pg-boss** (cola sobre el mismo Postgres) | Una pieza menos que operar por instalación. |
| Validación | **Zod** | Un esquema = tipo + validación. |
| Fechas | **Temporal API** (`temporal-polyfill`) o `date-fns-tz` | Cero aritmética manual de fechas. |
| Observabilidad | **Sentry** + logs estructurados (pino) | Ver §12. |
| Hosting | **Contenedores Docker portables** (ver §4.6) | El mismo artefacto corre en el servidor del estudio o en el nuestro; sin atarnos a un proveedor. |

> **Regla de dependencias:** antes de añadir una librería: (a) mantenimiento activo en los últimos 6 meses, (b) no hay solución nativa, (c) se anota en un ADR. Lockfile fijo y `pnpm audit` en CI.

---

## 4. Arquitectura

### 4.1 Estilo: **monolito modular, una instalación por estudio**

Un despliegue por estudio, con módulos de dominio de fronteras claras. Sin microservicios.

```
/
├─ apps/
│  └─ web/                  # Next.js: sitio público + app cliente + panel admin
├─ packages/
│  ├─ domain/               # LÓGICA PURA de negocio. Sin DB, sin HTTP, sin React.
│  │   ├─ booking/          # reglas de reserva, cancelación, créditos, lista de espera
│  │   ├─ scheduling/       # clases, recurrencia, zonas horarias
│  │   ├─ billing/          # paquetes, precios, pagos manuales
│  │   └─ access/           # roles y permisos
│  ├─ db/                   # esquema Drizzle, migraciones, repositorios
│  ├─ api/                  # casos de uso (application layer) + Zod
│  ├─ payments/             # interfaz PaymentProvider + adaptadores
│  ├─ notifications/        # interfaz Notifier + adaptadores
│  ├─ ui/                   # componentes compartidos
│  └─ config/               # tsconfig, eslint, tailwind base
├─ studios/                 # UNA carpeta por estudio: SOLO configuración y assets (§4.4)
│  └─ <slug>/
│      ├─ studio.config.ts  # nombre, zona, moneda, políticas, módulos activos
│      ├─ theme.css         # tokens de marca
│      ├─ content.es.json   # textos editables de la web pública
│      └─ assets/           # logo, fotos
├─ docs/
│  ├─ adr/                  # Architecture Decision Records
│  └─ runbooks/
├─ STANDARDS.md
└─ CLAUDE.md                # resumen operativo para IA (apunta a este documento)
```

### 4.2 Capas y dirección de dependencias

```
UI (apps/web)  ──►  api (casos de uso)  ──►  domain (reglas puras)
                         │
                         └──►  db / payments / notifications (adaptadores)
```

- `domain` **no importa nada** de infraestructura; se testea en milisegundos.
- `api` orquesta: valida → carga → llama a `domain` → persiste en una transacción → emite eventos.
- La UI **no** contiene reglas de negocio ni SQL.
- Se hace cumplir con `dependency-cruiser` / `eslint-plugin-boundaries` en CI.

### 4.3 Eventos de dominio (outbox transaccional)

Cada hecho relevante (`ReservaCreada`, `ReservaCancelada`, `PagoConfirmado`, `CupoLiberado`…) se guarda **en la misma transacción** que el cambio y un worker lo entrega. Los efectos secundarios (WhatsApp, lista de espera) nunca se pierden ni ocurren si la transacción falla.

### 4.4 Personalización sin romper el código base ⭐

Es el riesgo central de un producto "a medida": **terminar con N forks imposibles de mantener**. Reglas:

1. **Una sola rama de producto** (`main`). Prohibido crear ramas o copias del código por estudio.
2. Lo que varía entre estudios vive **solo en `studios/<slug>/`** y en la base de datos de cada uno:
   - **Marca**: logo, colores, tipografías, fotos (tokens CSS).
   - **Contenido**: textos de la web pública, coaches, tipos de clase, precios.
   - **Políticas**: ventana de cancelación, penalizaciones, límites, vencimiento de paquetes.
   - **Sala**: n.º de camillas y plano (parametrizable).
   - **Módulos activos** (feature flags): lista de espera, WhatsApp, pagos QR, facturación, etc.
3. Si un estudio pide algo que **no cabe en configuración**, se evalúa:
   (a) ¿es útil para otros? → se construye en el núcleo **detrás de un flag**, disponible para todos;
   (b) ¿es realmente único? → se implementa como **extensión por punto de extensión definido** (interfaz/adaptador), nunca editando el núcleo;
   (c) se registra en un ADR con costo de mantenimiento y se **cobra aparte**.
4. **Todas las instalaciones salen del mismo código base.** Con pago único, un estudio puede quedarse en una versión vieja (no contrató mantenimiento): por eso las migraciones y la configuración son **compatibles hacia atrás entre versiones** y cada instalación registra su versión (§4.7).
5. Un test de CI carga **cada** `studios/*/studio.config.ts` y valida su esquema; y corre un smoke E2E contra el estudio de ejemplo.
6. **Herramientas** (`packages/studio` + `scripts/studio.ts`):
   - `pnpm studio:new <slug> "<Nombre>"` copia `studios/_template` (los reemplazos `__SLUG__`/`__NAME__`).
   - `pnpm studio:check [slug]` valida config (Zod), `content.es.json`, variables de `theme.css` y `assets/`.
   - `pnpm studio:setup <slug> [--production]` migra la base (`DATABASE_URL`) y siembra las camillas; es idempotente.
7. **`dataStatus`**: `example` (relleno) o `confirmed` (validado con el estudio). `studio:setup --production` **se niega** a instalar un estudio `example`.
8. La marca vive **solo** en `theme.css` (variables `--brand-*`); no se duplica en la configuración.

### 4.5 Una instalación por estudio

- Cada estudio: **su base de datos**, sus secretos, su dominio (`reservas.estudio.com` o subdominio nuestro), su configuración. Despliegue automatizado y repetible (`pnpm deploy:studio <slug>`).
- Sin `studio_id` en las tablas: el aislamiento es físico, y el esquema es más simple.
- Migraciones: se aplican por estudio con un script que reporta el resultado; para los estudios con plan de mantenimiento se corre sobre **todos** en lote y, ante fallo, se detiene sin continuar con el resto.
- Backups, monitoreo y alertas **por instalación** (§12).

### 4.6 Modelos de hosting: el estudio lo paga o lo gestionamos nosotros

Cada estudio elige uno de dos modelos; **el software es idéntico**:

| | **A. Gestionado por nosotros** | **B. Por cuenta del estudio** |
|---|---|---|
| Dominio y hosting | Los contratamos nosotros y se cobran **aparte** (recurrente o por adelantado, ver §4.7) | El estudio contrata y paga su dominio y su hosting a su nombre |
| Quién despliega y monitorea | Nosotros | Nosotros, con accesos delegados (o el estudio, si tiene técnico) |
| Titularidad | Del estudio en cuanto a datos y dominio; nosotros operamos | Del estudio (cuentas a su nombre) |
| Backups/soporte | Incluidos | Incluidos si nos dan acceso; si no, responsabilidad del estudio |

Reglas que lo hacen posible:
1. **Todo corre en Docker** (`docker compose` o equivalente) con configuración 100 % por variables de entorno. Sin dependencias de un proveedor propietario.
2. **El dominio siempre debe quedar a nombre del estudio**, aunque lo gestionemos nosotros (evita secuestro de marca y facilita migrar).
3. **Backups exportables** (`pg_dump` + archivos subidos) y procedimiento de **migración/entrega** documentado en un runbook: el estudio puede llevarse sus datos y su instalación.
4. Los **accesos delegados** (DNS, servidor) se guardan en un gestor de secretos, nunca en el repo ni en chats.
5. En el modelo B se firma un acuerdo de **niveles de servicio** distinto (qué cubrimos y qué no).

### 4.7 Modelo comercial: pago único

El estudio paga **una vez** por la implementación. Esto cambia la operación: **sin ingreso recurrente, el soporte y las actualizaciones son un costo nuestro**, así que hay que acotarlos desde el contrato.

Estructura recomendada (a validar con el cliente y un asesor legal):

| Concepto | Cómo se cobra |
|---|---|
| **Implementación** (instalación, configuración de marca, carga inicial, capacitación) | **Pago único** |
| **Garantía** de correcciones de errores (p. ej. 60–90 días tras la entrega) | Incluida en el pago único |
| **Cambios y funciones nuevas** fuera del alcance acordado | Cotización aparte por trabajo (§4.4) |
| **Hosting y dominio** | A cargo del estudio, o gestionado por nosotros con cuota aparte (§4.6) |
| **Plan de mantenimiento** (actualizaciones, parches de seguridad, monitoreo, backups, soporte) | **Opcional**, cuota aparte (mensual o anual) |

Consecuencias técnicas obligatorias:
1. **Alcance congelado por contrato**: el MVP de §1.1 es el entregable; todo lo demás es adicional.
2. **Sin mantenimiento no hay actualizaciones automáticas.** El estudio queda en su versión; los parches críticos de seguridad se ofrecen como excepción documentada.
3. **Versión visible**: cada instalación expone y registra su versión; el inventario (§12) marca fin de garantía y estado del plan.
4. **Backups y entrega de datos incluidos en la entrega** (§4.6): el estudio siempre puede llevarse lo suyo.
5. **Propiedad intelectual**: el código base es nuestro; el estudio recibe una **licencia de uso perpetua** para su instalación, y los datos/marca/contenido son del estudio. Evita que cada "pago único" nos obligue a mantener un fork.
6. **Sin dependencias de licencias recurrentes ocultas**: servicios de terceros (email, WhatsApp, hosting) los paga el estudio y deben listarse con su costo estimado en la propuesta.

---

## 5. Núcleo de reservas — reglas de diseño

Parte crítica. Cualquier cambio aquí exige tests de concurrencia y revisión extra.

### 5.1 Modelo mínimo

`room` · `resource` (camilla) · `class_type` · `class_template` (recurrencia) · `class_session` (clase concreta) · `booking` · `waitlist_entry` · `package_plan` · `package_purchase` · `credit_ledger` · `payment` · `customer` · `staff` · `user` (con rol) · `outbox_event` · `idempotency_key`.

### 5.2 Prevención de doble reserva (obligatoria, en la base de datos)

- Una camilla en una clase solo puede tener **una reserva activa**:
  `UNIQUE (session_id, resource_id) WHERE status IN ('held','confirmed','attended','no_show')` (índice parcial; solo `cancelled` y `expired` liberan el lugar). El predicado se verifica con un test contra `seatOccupyingStatuses` del dominio.
- Un cliente no puede tener **dos reservas activas en la misma clase**: constraint análoga `(session_id, customer_id)`.
- Si el modelo evoluciona a rangos de tiempo, se usa **exclusion constraint GiST** con `tstzrange` + `btree_gist`.
- El código captura errores por **SQLSTATE** (`23505`, `23P01`), **nunca** por el texto, y los traduce a errores de dominio.
- **Prohibido** "consultar si está libre y luego insertar" como única protección (carrera bajo `READ COMMITTED`).

### 5.3 Holds (retención temporal)

Al elegir camilla, se crea un `booking` `held` con `expires_at` (p. ej. 10 min si hay pago en línea; configurable). Un job lo expira y libera la camilla. El `held` participa del constraint de §5.2.

### 5.4 Máquina de estados de una reserva

```
held ──► confirmed ──► attended
  │         │  └────► no_show
  │         └──────► cancelled (a tiempo → devuelve crédito / tarde → lo consume)
  └──► expired
```

Las transiciones válidas viven **solo** en `packages/domain/booking`. Cualquier transición fuera de la tabla lanza error; se testea la tabla completa.

### 5.5 Créditos y paquetes: libro mayor (ledger)

- El saldo **no es un campo editable**: es la suma de un `credit_ledger` **append-only** (compra, uso, devolución, vencimiento, ajuste manual con motivo y autor).
- Cada movimiento referencia el `booking`/`payment` que lo causó. Auditable de punta a punta.
- Créditos con **vencimiento**, consumo FIFO (vence primero, se usa primero).
- Reserva y consumo de crédito ocurren en **la misma transacción**.

### 5.6 Idempotencia

- Toda operación que crea reservas o pagos acepta una **clave de idempotencia**; repetirla devuelve el mismo resultado.
- Los eventos de pasarelas/bancos se registran con `provider_event_id` único: reentregas no acreditan dos veces.

### 5.6.1 Orden de locks (aprendido en Fase 1)

Toda operación que toque créditos de un cliente **bloquea primero la fila del cliente** (`SELECT … FOR UPDATE`) y recién después reclama claves de idempotencia, inserta reservas o escribe en el ledger. Hacerlo al revés provoca *deadlocks* (`40P01`) entre peticiones del mismo cliente: lo detectó el test de concurrencia. Orden fijo: **sesión → cliente → reserva**.

La **sesión** (la clase) va primero desde la Fase 4a: reservar la toma `FOR SHARE` (muchos reservan a la vez) y cancelar la clase la toma `FOR UPDATE` (espera a las reservas en curso, y las siguientes ya la ven cancelada). Sin ese lock, una reserva podía colarse en una clase que se estaba cancelando. Al cancelar una clase se bloquean los clientes afectados **en orden de id**, para que dos cancelaciones nunca se esperen en círculo. Los tests deterministas (`scheduling.concurrency.test.ts`) sostienen el lock de una operación a medias y comprueban que la otra espera; las carreras aleatorias solas no detectaban la ausencia del lock.

### 5.7 Políticas configurables por estudio

Ventana de cancelación, penalización por cancelación tardía/no-show, límite de reservas por semana, anticipación máxima, vencimiento de paquetes, lista de espera. Configuración **tipada y validada** en `studio.config.ts` (y editable en el panel cuando corresponda), **no `if` por estudio en el código**.

---

## 6. Seguridad y datos personales

- **Aislamiento por instalación** (§4.5) en lugar de RLS multi-tenant. Credenciales de DB distintas por estudio; nunca compartir secretos entre instalaciones.
- Ingreso con **correo + contraseña** (scrypt; 10–128 caracteres, sin contraseñas comunes; **10 fallos/hora por email y 20 por IP**). El **código por correo** (8 dígitos) ya no inicia sesión: verifica el correo y permite crear/restablecer la contraseña. Códigos: (10 min, un uso, 5 intentos por código, **10 fallos/hora acumulados por email y 20 por IP**, 5 pedidos/15 min por email y 20 por IP) y sesión opaca de 30 días. **El correo se verifica antes de crear la cuenta** (registro pendiente → código → cuenta). En la base solo hay **hashes** (HMAC del código, SHA-256 del token). Respuestas **sin enumeración** de usuarios. Detalle y límites en ADR-0003.
- Sesiones en cookie `httpOnly`, `Secure`, `SameSite=Lax`; CSRF en mutaciones (capa web, fase 4).
- Roles: `owner`, `admin`, `coach`, `front_desk`, `customer`. **Matriz de permisos única** en `domain/access`, verificada en cada caso de uso (no solo en la UI). El cliente solo accede a lo suyo.
- Rate limiting en login/OTP, creación de reservas y formularios públicos; protección anti-spam en OTP (costo de SMS/WhatsApp).
- Secretos solo en variables de entorno/gestor de secretos; **nunca** en el repo (escaneo de secretos en CI). Los de cada estudio, separados.
- **Nunca** guardar datos de tarjeta: lo hace la pasarela.
- Datos personales mínimos (nombre, teléfono, email, historial). El registro guarda la **fecha de consentimiento** (`customer.consent_at`) y no se completa sin aceptar la política de privacidad. Exportar y borrar los datos de un cliente debe ser posible. Bolivia no tiene aún una ley integral de protección de datos personales equivalente al GDPR *(⚠️ verificar con asesoría legal)*; aun así se aplican buenas prácticas y el consentimiento explícito en el registro. Política de privacidad y términos por estudio.
- Logs sin datos sensibles. Backups automáticos con restauración **probada** trimestralmente.
- Cabeceras de seguridad (CSP, HSTS, X-Frame-Options); revisión OWASP Top 10 en cada release.

---

## 7. Datos y migraciones

- **Toda** modificación de esquema es una migración versionada y revisable. Prohibido tocar la DB a mano.
- Migraciones **compatibles hacia atrás** (expand → migrate → contract): nunca borrar/renombrar una columna en el mismo despliegue que deja de usarla. Esto es crítico porque hay **varias bases en distintas versiones**, actualizadas en momentos distintos.
- Nombres: tablas/columnas en `snake_case` **en inglés**; código en inglés; **textos de usuario en español** (i18n, §10).
- Claves primarias `uuid` v7. Todas las tablas con `created_at`, `updated_at`; `deleted_at` solo donde haya valor de auditoría.
- Dinero: `integer` en centavos + `currency` (`BOB` por defecto; ISO 4217).
- Seeds reproducibles, separados de producción.

---

## 8. Tiempo y zonas horarias

- En DB: `timestamptz` (UTC). Cada estudio define su `timezone` IANA; en Bolivia es `America/La_Paz` (UTC−4, **sin horario de verano**), pero **no se hardcodea**: se lee de la configuración.
- Las clases recurrentes se definen en **hora local del estudio** ("lunes 07:00") y se **materializan** como `class_session` concretas.
- Prohibido `new Date()` suelto en la lógica de negocio: se inyecta un **`Clock`** para testear con tiempo controlado.
- Prohibido sumar milisegundos a mano para "un día"/"una semana".
- Tests de borde obligatorios: medianoche, fin de mes, año bisiesto, cancelación justo en el límite de la ventana y, aunque Bolivia no tenga DST, una zona con DST como caso de prueba para no atar el código a una sola zona.

---

## 9. Pagos, facturación y API

### 9.1 Pagos en Bolivia (sin Stripe)

Todo pago pasa por la interfaz `PaymentProvider`; el dominio no sabe qué método se usó. Adaptadores, en orden de implementación recomendado:

1. **`ManualProvider` (primero, siempre disponible):** efectivo en el estudio, transferencia bancaria, o **QR del estudio con comprobante**. El cliente reserva → el pago queda `pending` → recepción/admin lo **confirma manualmente** (con foto del comprobante opcional) → se acreditan los créditos. Es lo que hoy hacen la mayoría de estudios y no depende de terceros.
2. **QR Simple / pasarela local (después):** el **QR Simple** es el estándar interoperable boliviano; integrarlo exige pasar por un banco o una pasarela/agregador local (p. ej. **Libélula**, que reporta tarjeta, QR, Tigo Money y Banco Nacional). Cada medio requiere relación contractual con una entidad financiera y el alta del comercio. ⚠️ No encontré documentación pública de APIs; hay que contactar a los proveedores para requisitos, costos y tiempos (§16, pendiente E).
3. **Tigo Money / billeteras**, tarjetas, vía el mismo agregador.

Reglas: estados de pago `pending → confirmed → refunded/failed`; confirmaciones **idempotentes** (§5.6); cada confirmación manual registra **quién y cuándo**; conciliación diaria exportable para el admin; webhooks (cuando existan) con verificación de firma, respuesta rápida y proceso en job.

### 9.2 Facturación (SIN / SIAT)

Bolivia exige facturación electrónica por grupos de contribuyentes mediante el **SIAT** del Servicio de Impuestos Nacionales. Los plazos por grupo se han ido prorrogando y las fuentes que encontré se contradicen, así que ⚠️ **hay que verificar la normativa vigente y qué obligaciones tiene cada estudio** (§16, pendiente D).
Decisión de diseño: la emisión de facturas va detrás de una interfaz `InvoiceProvider` y es un **módulo opcional por estudio**. Hasta confirmar requisitos, el sistema registra los pagos con los datos necesarios (NIT/CI, razón social) y deja la factura a cargo del sistema que el estudio ya use; luego se integra el adaptador (propio o de un proveedor autorizado).

### 9.3 API y contratos

- Lógica expuesta como **casos de uso** tipados (Server Actions / route handlers finos). Si se abre API a terceros: REST + OpenAPI generado desde Zod.
- Errores con forma estable `{ code, message, details? }`; los `code` son contrato (`BOOKING_RESOURCE_TAKEN`, `CREDITS_INSUFFICIENT`…) y la UI los traduce.
- Paginación por cursor; nunca colecciones sin límite.
- Versionar la API pública (`/v1`) y no romper contratos sin aviso.

---

## 10. Frontend, UX e i18n

- **Mobile-first**: el cliente reserva desde el celular. Objetivo: reservar en ≤ 4 toques desde la web del estudio. Considerar conexiones móviles lentas/inestables (peso de página bajo, estados de carga y reintento).
- **Accesibilidad WCAG 2.2 AA**: teclado, foco visible, contraste, `aria`; el plano de camillas operable sin ratón y legible por lector de pantalla.
- **Marca por estudio** como datos (tokens CSS desde `studios/<slug>/theme.css`); cero nombre/marca de un estudio hardcodeada en componentes.
- **i18n desde el día 1** (`next-intl`): español de Bolivia por defecto, textos fuera del código; moneda `Bs`, fechas y zona del estudio. Dejar la puerta abierta a otros idiomas (inglés para turistas, si aplica).
- Estados siempre contemplados: cargando, vacío, error, sin permiso, sin conexión.
- Core Web Vitals en la web pública: LCP < 2.5 s, INP < 200 ms, CLS < 0.1. Imágenes optimizadas y con `alt`.
- Cupos en tiempo real (revalidación + SSE); el servidor revalida al reservar de todos modos.
- Componentes pequeños, sin lógica de negocio, props tipadas, un archivo por componente.

---

## 11. Estrategia de pruebas

### 11.1 Pirámide

| Nivel | Herramienta | Qué cubre | Cuándo |
|---|---|---|---|
| **Unidad** | Vitest | `domain/*` puro: reglas, estados, créditos, fechas | Cada guardado / pre-commit |
| **Propiedades** | fast-check | Invariantes (11.3) | CI |
| **Integración** | Vitest + **Postgres real** (Testcontainers) | Repositorios, constraints, transacciones, migraciones | Pre-push / CI |
| **Concurrencia** | Vitest + Postgres real | N peticiones simultáneas por la misma camilla → exactamente 1 gana | CI |
| **Contrato** | Zod + fixtures de webhooks/proveedores | Pagos, notificaciones | CI |
| **Configuración** | Vitest | Cada `studios/*/studio.config.ts` valida contra su esquema | CI |
| **E2E** | Playwright (móvil + desktop) | Flujos críticos (11.4) | CI + antes de release |
| **Accesibilidad** | axe-core en Playwright | Sin violaciones AA en pantallas clave | CI |
| **Carga** | k6 | Pico de reservas cuando se abre la agenda | Antes de release mayor |

> **No se mockea la base de datos** en integración: los constraints *son* el producto. Se mockean solo servicios externos (pasarela, WhatsApp, email, SIN).

### 11.2 Cobertura mínima

- `packages/domain`: **≥ 95 %** líneas y ramas.
- `packages/api` y `packages/db`: **≥ 85 %**.
- UI: cubierta por E2E; no se persigue % en componentes.
- La cobertura es un **piso**, no una meta. Revisión de mutación (`Stryker`) periódica sobre `domain/booking`.

### 11.3 Invariantes que SIEMPRE deben cumplirse (property-based)

1. Nunca hay dos reservas activas para la misma camilla en la misma clase.
2. Nunca hay más reservas confirmadas que camillas de la sala.
3. `saldo = suma(ledger)` y no queda negativo por una reserva normal.
4. Cancelar y volver a reservar no crea ni destruye créditos fuera de la política.
5. Repetir una operación con la misma clave de idempotencia produce un solo efecto.
6. Un pago confirmado dos veces acredita una sola vez.
7. Ningún usuario con rol `customer` puede leer ni modificar datos de otro cliente.

### 11.4 Flujos E2E críticos (nunca pueden romperse)

1. Registro/ingreso de cliente (contraseña + verificación de correo).
2. Ver horarios → elegir camilla → usar crédito o pagar → reserva confirmada → aviso por WhatsApp/email.
3. Cancelar a tiempo (devuelve crédito) y cancelar tarde (consume).
4. Dos clientes eligen la misma camilla a la vez → uno recibe aviso claro.
5. Compra de paquete: recepción cobra (efectivo/transferencia/QR) → créditos acreditados; anulación por admin/owner (ADR-0004). Pendiente: pago rechazado/reembolsado.
6. Lista de espera: se libera cupo → se notifica y asigna según regla.
7. Admin: crear clase recurrente, ver asistentes, marcar asistencia, ajustar créditos con motivo.
8. Permisos: un `coach`/`customer` no accede a pantallas o acciones de admin.
9. **Instalación nueva**: crear un estudio desde su carpeta `studios/<slug>`, migrar, sembrar y completar una reserva.

### 11.5 🔁 **EL LOOP DE PRUEBAS (obligatorio por cada funcionalidad)**

Cada vez que se añade o cambia una funcionalidad se ejecuta este ciclo **hasta que termine en verde**. No se avanza a otra tarea con el loop abierto.

```
┌────────────────────────────────────────────────────────────────┐
│ 1. DEFINIR   Criterios de aceptación escritos (qué es "hecho")  │
│ 2. ROJO      Escribir tests que fallan (unidad + integración    │
│              + borde + error + concurrencia si aplica)          │
│ 3. VERDE     Implementar lo mínimo para pasarlos                │
│ 4. REFACTOR  Limpiar sin cambiar comportamiento; tests en verde │
│ 5. GATE      Ejecutar la batería completa (pnpm verify)         │
│ 6. ¿FALLA?   → diagnosticar causa raíz → corregir → volver a 5  │
│ 7. EXPLORAR  Intentar romperlo: entradas absurdas, doble clic,  │
│              concurrencia, red lenta, rol equivocado, otra      │
│              configuración de estudio                           │
│ 8. ¿ENCONTRÓ ALGO? → escribir el test que lo reproduce → ir a 3│
│ 9. CIERRE    Tres pasadas limpias consecutivas de `pnpm verify` │
│              + checklist de §13 → recién entonces "hecho"       │
└────────────────────────────────────────────────────────────────┘
```

Reglas del loop:

- **`pnpm verify`** es el único comando de la verdad: `typecheck → lint → unit → integración → concurrencia → configs de estudios → build → e2e`. Si no pasa, no se integra.
- **Prohibido** "arreglar" un test fallido debilitándolo, saltándolo (`skip`/`only`), subiendo timeouts sin causa o borrándolo. Si el test está mal, se explica en el commit por qué.
- **Test flaky = bug.** Se repara o se elimina con justificación; no se reintenta hasta que pase. CI repite 10 veces los tests de concurrencia para detectar flakiness.
- **Todo bug empieza con un test que lo reproduce** (rojo) y termina con ese test en verde (regresión permanente).
- **Anti-bucle infinito:** si tras **5 iteraciones** la misma falla persiste, se detiene, se documenta lo aprendido y se replantea el enfoque o se pide decisión.
- **Un test que falla tras un cambio "no relacionado" es información**: se investiga la dependencia oculta.
- Cada ciclo deja evidencia: salida de `pnpm verify` y resumen de lo probado, en la descripción del PR.
- **Antes de actualizar una instalación en producción** se corre el smoke E2E contra una copia de su base (staging por estudio, o restauración de backup reciente).

---

## 12. Observabilidad y operación

- **Logs estructurados** (JSON) con `request_id`, `studio` (slug), `user_id` (id, no email), `booking_id`.
- **Errores** a Sentry etiquetados por estudio; alertas por tasa de error de reservas y de confirmaciones de pago fallidas.
- **Métricas** técnicas y de negocio: reservas/min, % de fallos de reserva, holds expirados, p95 de `crear reserva`.
- **Health checks** (`/healthz`, `/readyz`) y *synthetic check* que reserva y cancela en cada instalación cada 5 min.
- **Entornos:** `local` → `preview` (por PR) → `staging` → `production (por estudio)`.
- **Despliegue por oleadas** (estudios con plan de mantenimiento): nueva versión → estudio interno/de prueba → un estudio piloto → resto. Migraciones automáticas con reporte por estudio; **rollback documentado**.
- **Feature flags** por estudio para liberar y activar módulos de forma gradual.
- **SLO inicial:** 99.9 % de disponibilidad del flujo de reserva; RPO ≤ 15 min, RTO ≤ 2 h (ajustable al costo del hosting).
- **Inventario de instalaciones** (`studios/` + panel interno): versión desplegada, estado de backup, vencimiento de dominio/certificado, fin de garantía y estado del plan de mantenimiento.
- Runbooks en `docs/runbooks/` (caída de DB, pago duplicado, WhatsApp bloqueado, fuga de datos, restauración de backup).

---

## 13. Definición de "Hecho" (Definition of Done)

- [ ] Criterios de aceptación escritos y cumplidos.
- [ ] Loop §11.5 completado (3 pasadas limpias de `pnpm verify`).
- [ ] Tests para: caso feliz, bordes, errores, permisos y (si aplica) concurrencia e idempotencia.
- [ ] Funciona con **más de una configuración de estudio** (no solo la del primero).
- [ ] Sin `any`, sin `console.log` sueltos, sin TODO sin issue asociado.
- [ ] Textos en i18n; sin marca/estudio hardcodeado.
- [ ] Accesibilidad verificada (teclado + axe) en lo que toque UI.
- [ ] Migraciones compatibles hacia atrás y probadas con datos existentes.
- [ ] Sin secretos ni datos personales en código, logs o capturas.
- [ ] Documentación actualizada (README del módulo, ADR si hubo decisión, este documento si cambia una regla).
- [ ] Revisado (otra persona, o auto-revisión con `/code-review` si se trabaja en solitario).

---

## 14. Convenciones de código y flujo de trabajo

**Código**
- Formato y lint automáticos con **Biome**, en pre-commit (`lefthook`) y CI.
- Nombres de código en **inglés**; comentarios y textos de usuario en **español**. Un comentario explica el *porqué*.
- Archivos pequeños y enfocados; funciones puras donde sea posible; sin efectos al importar.
- Errores con tipos de dominio; nunca `catch {}` vacío.
- Imports por alias de paquete; sin dependencias circulares.

**Git**
- `main` protegida: solo por PR con CI en verde. **Una sola línea de producto** (§4.4).
- Ramas: `feat/…`, `fix/…`, `chore/…`, `docs/…`. **Conventional Commits** (`feat(booking): …`).
- PRs ≤ ~400 líneas de diff cuando se pueda; descripción con qué cambia, cómo se probó y riesgos.
- Versionado semántico + changelog; las instalaciones registran qué versión corren.

**Trabajo con IA (Claude Code)**
- `CLAUDE.md` en la raíz resume comandos (`pnpm verify`), estructura y apunta a este documento.
- La IA debe: leer este documento antes de cambios grandes, respetar el loop §11.5, hacer cambios quirúrgicos, **no inventar APIs/columnas** (verificar contra el esquema y la documentación real de cada proveedor), y reportar con honestidad qué probó y qué no.
- Toda decisión arquitectónica nueva se registra como ADR.

---

## 15. Gobernanza del documento y ADRs

- Decisiones importantes en `docs/adr/NNNN-titulo.md` (contexto → decisión → alternativas → consecuencias).
- Este documento se versiona con el código. Cambiar una regla = PR que modifica `STANDARDS.md` **antes** del código que la incumple.
- Revisión completa cada trimestre o ante un cambio grande de stack.

---

## 16. Decisiones

### Tomadas ✅
| # | Decisión |
|---|---|
| 1 | Repo definitivo: `git@github.com:MateoBazo/pilates.git`. El prototipo anterior (`DiegoVZ1305/pilates`) queda como **referencia de diseño** (marca, plano de sala, flujo por pasos); sus reglas de `scripts/pruebas.mjs` se portan como primeros tests. |
| 2 | Mercado: Bolivia (BOB, `America/La_Paz`). Sin Stripe. |
| 3 | No es SaaS multi-tenant: instalación por estudio con suscripción por estudio (§4.5). |
| 4 | **Hosting y dominio**: el estudio los paga, o los gestionamos nosotros (§4.6). Docker portable. |
| 5 | **Pago manual** en el MVP (`ManualProvider`). |
| 6 | **Primer estudio**: registro de usuarios, gestión de reservas y lo básico (§1.1). |
| 7 | **Modelo comercial: pago único** por estudio (en lugar de suscripción), con servicios opcionales aparte (§4.7). |
| 8 | **Primer estudio: PilatesBO**, **10 camillas**. Horarios, paquetes, precios, políticas y coaches **aún no definidos**: se usan valores de ejemplo editables en su `studio.config.ts` hasta tenerlos. |

### Pendientes ⚠️
| # | Decisión | Recomendación |
|---|---|---|
| A | **Horarios, paquetes, precios, política de cancelación, coaches y marca de PilatesBO.** | Arrancar con datos de ejemplo; reunión de relevamiento antes del piloto. **No bloquea** las fases 0–5. |
| B | **Proveedor de hosting** (sin definir). | Decidir antes del piloto (fase 9). Hasta entonces, desarrollo local con Docker. |
| C | ~~Email transaccional/OTP~~ → **resuelto: SMTP propio** (ADR-0003). Falta tener el servidor/cuenta SMTP del primer estudio y configurar SPF/DKIM/DMARC. | Se necesita antes del piloto, no para desarrollar. |
| D | **Facturación SIAT**: ¿está el estudio obligado y qué sistema usa hoy? | Verificar con su contador; post-MVP. |
| E | **Pasarela QR Simple**: contactar a Libélula/bancos para requisitos y costos. | En paralelo al MVP; no bloquea. |
| F | **Precio del pago único, duración de la garantía y precio del plan de mantenimiento opcional** (§4.7). | Definir y firmar el alcance (§1.1) antes de empezar a construir para el cliente. |
| G | **Datos personales**: consulta legal sobre consentimiento y política de privacidad. | Plantilla revisada por un abogado, reutilizable. |

---

## 17. Hoja de ruta propuesta (tras aprobar este documento)

| Fase | Entrega | Salida verificable |
|---|---|---|
| **0 — Fundaciones** | Repo nuevo, monorepo, TS estricto, CI, `pnpm verify`, Postgres + Testcontainers, CLAUDE.md, ADR-0001 | CI verde con un test trivial de punta a punta |
| **1 — Núcleo de dominio** | `domain/booking`, `credit_ledger`, máquina de estados, constraints en DB | Tests de concurrencia y property-based en verde |
| **2 — Config por estudio** | `studio.config.ts`, tema, contenido, script de alta de estudio | E2E #9 |
| **3 — Auth y roles** | Contraseña + código de correo, sesiones, matriz de permisos | E2E #1 y #8 |
| **4 — Reservar** | Horarios, plano de camillas, holds, reserva con crédito, cancelación | E2E #2, #3, #4 |
| **5 — Pagos y paquetes** | `PaymentProvider` + `ManualProvider`, compra de paquetes, conciliación | E2E #5 |
| **6 — Panel del estudio** | Clases recurrentes, asistentes, asistencia, clientes, reportes | E2E #7 |
| **7 — Avisos** | **Confirmación por WhatsApp (click-to-chat)**, ADR-0005; el correo queda solo para códigos. Outbox de correos descartado por ahora (rama `feat/correos`) | E2E del botón y del mensaje |
| **8 — Web pública por estudio** | Landing con marca y contenido por estudio, SEO | Lighthouse/axe en verde |
| **9 — Piloto** | Despliegue del primer estudio real, monitoreo, runbooks, backups probados | Checklist de lanzamiento |
| **10 — Post-MVP** | WhatsApp automático → lista de espera (E2E #6) → pasarela QR → SIAT | Contract tests con el proveedor |

---

### Fuentes de la investigación
- Stack SaaS/Next.js 2026: [Makerkit](https://makerkit.dev/blog/saas/saas-stack-2026), [TurboStarter](https://www.turbostarter.dev/blog/best-saas-stack-2026), [Supabase KB](https://supabase.com/kb/faqs/nextjs/tech-stack-nextjs).
- Doble reserva con Postgres: [Exclusion constraints](https://dev.to/ripazocom/preventing-double-bookings-with-postgresql-exclusion-constraints-5efn), [vs. SERIALIZABLE](https://dev.to/franckpachot/postgresql-exclude-constraints-for-better-concurrency-than-serializable-pob), [Django docs](https://docs.djangoproject.com/en/5.2/ref/contrib/postgres/constraints).
- Pagos Bolivia: [Libélula (plugin WHMCS)](https://marketplace.whmcs.com/product/7911-libelulabo), [Livees Checkout](https://wordpress.org/plugins/livees-checkout/), [ASFI sobre QR](https://asfi.gob.bo/sites/default/files/2025-07/El%20uso%20del%20QR%20ha%20dinamizado%20el%20sistema%20de%20pagos%20en%20Bolivia.pdf), [BCB sobre pasarelas](https://internetbolivia.org/file/2023/06/E-commerce-y-la-regulacion-de-pagos-digitales-en-Bolivia.pdf).
- Facturación Bolivia: [Edicom](https://edicomgroup.com/es/blog/como-es-la-factura-electronica-en-bolivia), [Portal ERP](https://portalerp.com/latam/noticia/bolivia-amplia-plazo-para-implementar-la-facturacion-electronica), [SIN RND 102600000025](https://www.impuestos.gob.bo/wp-content/uploads/2026/07/RND-102600000025.pdf).
- Limitaciones: gran parte son blogs de industria o de proveedores, no documentación oficial. No hallé APIs públicas de QR Simple/Libélula, y las fuentes sobre plazos SIAT se contradicen: ambos puntos están marcados ⚠️ para verificar.

## 17. Capa web (Fase 4b)
- **Next.js (App Router) + Tailwind**, `apps/web`. Mutaciones por *server actions* (Next rechaza las peticiones cuyo `Origin` no coincide con el `Host`: defensa CSRF), más cookie `SameSite=Lax`.
- **Sesión**: cookie opaca `HttpOnly`; en producción `Secure` y prefijo `__Host-`. El token nunca llega al JavaScript de la página.
- **IP del cliente**: solo se confía en `X-Forwarded-For`/`X-Real-IP` con `TRUST_PROXY=true` (detrás de nuestro proxy) y se toma la entrada de la derecha. Sin proxy de confianza no hay IP y rigen los límites por correo.
- **Cabeceras**: `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `COOP`. Pendiente: CSP estricta con nonces (revisar antes del piloto).
- **Idempotencia en la UI**: cada pantalla de reserva genera su clave; un doble clic reserva una sola vez.
- **E2E obligatorio** para los flujos de dinero y de acceso; los tests no se apoyan en datos compartidos.
