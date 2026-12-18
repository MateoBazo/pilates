# ADR-0003 — Autenticación propia: contraseña + código de correo + sesiones opacas

- **Estado:** aceptado — **decisión firme del equipo: la autenticación es propia, sin servicios externos de autenticación**
- **Fecha:** 2026-12-18 · **Revisado:** contraseña para ingresar; el código por correo solo verifica el correo y permite crear/restablecer la contraseña (ver «Revisión: contraseña»)

## Contexto
STANDARDS v0.4 proponía Better Auth. En Fase 3 todavía no existe `apps/web` (el framework HTTP que Better Auth necesita) y la librería trae su propio esquema y adaptador de ORM, lo que choca con el enfoque SQL-primero (ADR-0002).
El producto solo necesita acceso **sin contraseña** para clientes y equipo.

## Decisión
Implementar el mínimo necesario en `packages/api` + `packages/db`, detrás de interfaces (`Notifier`, funciones `requestLoginCode` / `verifyLoginCode` / `authenticate`):
- **Código OTP de 8 dígitos**, 10 min de vigencia, un solo uso, máx. 5 intentos por código, máx. 5 pedidos por email cada 15 min. En la base solo se guarda un **HMAC-SHA256** atado al id del desafío (secreto del servidor ≥ 32 caracteres), nunca el código.
- **Sesiones opacas** de 30 días: token aleatorio de 256 bits; en la base solo su SHA-256. Se revocan al cerrar sesión o desactivar la cuenta.
- **Sin enumeración de usuarios**: pedir código y registrarse responden igual exista o no el email; los errores de código son genéricos.
- **Verificación atómica**: bloqueo por email (advisory lock) + `FOR UPDATE` sobre el último desafío, ordenado por una secuencia (`seq`), no por `created_at` (puede empatar).
- **Permisos**: matriz única en `domain/access`, exigida en cada caso de uso (`requireAccess` / `requirePermission`).
- El primer owner se crea con `pnpm studio:owner` y solo una vez por instalación.

## Alternativas
- **Better Auth y otros servicios de identidad (Auth0, Clerk, Firebase Auth…)**: descartados por decisión del equipo; la identidad y las sesiones viven en la base de cada estudio.
- **Contraseñas**: más superficie de ataque (hash, recuperación, filtraciones) sin ventaja para este público.

## Consecuencias
- (+) Cero dependencias nuevas de auth; todo probado con Postgres real, incluida la concurrencia (canje doble, fuerza bruta paralela, ráfagas de pedidos).
- (−) Auth propia exige disciplina: revisar con `/security-review` antes del piloto y cuando se agregue la capa HTTP (cookies, CSRF, cabeceras).
- (−) Falta el proveedor de email real (decisión C); hoy hay `consoleNotifier` (se niega en producción) y `memoryNotifier` (tests).
- Pendiente para la capa web: cookie `httpOnly` + `Secure` + `SameSite=Lax`, protección CSRF y rate limiting por IP (el límite actual es por email).

## Entrega del código: SMTP propio (decisión C, resuelta)
El código viaja por **correo SMTP propio** (el del dominio del estudio o uno nuestro), sin servicios de terceros de identidad ni de envío transaccional. Adaptador `smtpNotifier` (nodemailer) tras la interfaz `Notifier`:
- **Cifrado obligatorio**: `starttls` (587) EXIGE subir a TLS antes de autenticar; `tls` (465) es implícito; `none` solo en desarrollo y se rechaza en producción. Nunca se envían credenciales sin cifrar.
- Configuración solo por variables de entorno (`.env.example`); validada al arrancar. Sin `SMTP_HOST` en producción la app **no arranca** (mejor que dejar a todos sin poder entrar).
- Destinatario validado (una sola dirección, sin saltos de línea) contra inyección de cabeceras; el asunto y el HTML escapan el nombre del estudio.
- El correo no lleva enlaces: no hay nada que clicar ni suplantar.
- Si el envío falla, el usuario **no ve el error** (mostrarlo revelaría qué emails existen cuando el correo está caído); el operador lo recibe por `onNotifyError`. El cliente puede volver a pedir el código.
- **Operación**: para que no caiga en spam, el dominio del remitente necesita SPF, DKIM y DMARC (se verifica en el alta del estudio; ver runbook de correo, pendiente).

## Verificación del correo y fuerza bruta (endurecimiento posterior)
**Verificar antes de crear.** Registrarse NO crea la cuenta: guarda un *registro pendiente* y envía un código de verificación. La cuenta (cliente + usuario, con `email_verified_at` y fecha de consentimiento) nace recién cuando se canjea ese código. Así nadie puede registrar el correo de otra persona con datos falsos; un nuevo intento sobre el mismo email reemplaza al anterior (el último gana) y el correo dice **a nombre de quién** se crea la cuenta. Las cuentas del equipo quedan verificadas en su primer ingreso.

**Por qué 8 dígitos y presupuestos acumulados.** Con 6 dígitos, 5 intentos por código y 5 códigos cada 15 min, un atacante paciente podía probar ~2.400 códigos por día contra un email (≈0,24 % diario). Ahora:
1. 8 dígitos (10⁸ combinaciones), generados con aleatoriedad criptográfica y guardados solo como HMAC.
2. **Presupuesto acumulado por email: 10 fallos por hora entre TODOS sus códigos** (pedir un código nuevo ya no reinicia los intentos). Máximo ≈240 intentos al día → ≈0,00024 % de acertar.
3. **Presupuesto por IP: 20 fallos por hora** y **20 pedidos de código por 15 min** (frena a quien prueba contra muchos emails o dispara correos).
4. Con el presupuesto agotado **ni se evalúa el código**: acertar o fallar da el mismo error (`AUTH_CODE_LOCKED`), sin señal para el atacante.

**Trade-off asumido.** El presupuesto por email permite que un atacante bloquee el ingreso de una víctima durante una hora fallando a propósito (denegación de servicio acotada). Se prefiere sobre el riesgo de toma de cuenta; el límite por IP lo encarece, y el equipo puede restablecer el acceso desde recepción/admin.

**Pendiente de la capa web.** Los límites por IP necesitan la IP real del cliente (`ClientInfo.ip`); detrás de un proxy se debe tomar de la cabecera de confianza y no de una enviada por el cliente. Más allá de eso: CAPTCHA o prueba de trabajo solo si aparece abuso real.

## Revisión: contraseña para ingresar
**Decisión del equipo:** se ingresa con **correo + contraseña**. El código por correo ya **no inicia sesión**: sirve para (1) verificar el correo al registrarse y (2) crear o restablecer la contraseña. Esto reemplaza el «acceso sin contraseña» inicial (y la alternativa «Contraseñas» descartada arriba). Todo lo anterior sobre códigos (8 dígitos, 10 min, un uso, presupuestos por email e IP, sin enumeración) se mantiene.

**Flujos** (funciones de `packages/api/src/auth.ts`):
- `registerCustomer` → guarda un *registro pendiente* con la contraseña **ya hasheada** y envía el código. `completeRegistration` (código correcto) crea la cuenta con el correo verificado y abre sesión. Nada existe antes de probar el control del correo.
- `login(email, contraseña)` → sesión de 30 días.
- `requestPasswordReset` + `resetPassword(código, contraseña nueva)` → define la contraseña. Es también como el **equipo** (creado por el owner sin contraseña) la establece la primera vez.
- Un código de un propósito **no sirve** para el otro (registro ≠ restablecer), aunque coincida el número.

**Contraseñas**
- **scrypt** de Node (`crypto.scrypt`, N=2¹⁵, r=8, p=1, sal de 16 bytes), sin dependencias. El hash guarda sus parámetros (`scrypt$N$r$p$sal$hash`) para poder subir el costo sin invalidar contraseñas. Comparación en tiempo constante. Entrada normalizada a NFKC («ñ» igual escrita de dos formas).
- Política (NIST 800-63B): mínimo 10 y máximo 128 caracteres, lista de contraseñas comunes, no puede ser el correo ni el nombre. Sin reglas de mayúsculas/símbolos. Se valida **antes** de gastar un código.
- La contraseña nunca viaja en el correo, ni en URLs, ni en logs, ni en mensajes de error.

**Ataques cubiertos**
- **Adivinar contraseñas:** presupuesto de **10 fallos por hora por email** y **20 por IP**; con el presupuesto agotado ni la contraseña correcta se evalúa (el límite no es un oráculo). El email se bloquea durante la verificación, así que 30 intentos en paralelo no superan el presupuesto (probado). Un ingreso exitoso no reinicia el contador.
- **Enumeración de cuentas:** mismo error y mismo costo de CPU (se gasta un scrypt aunque el correo no exista) para correo inexistente, sin contraseña, inactivo o clave errónea.
- **Recuperación:** pedir el código responde igual exista o no la cuenta. Al restablecer: se cierran **todas** las sesiones anteriores y se perdona el bloqueo por intentos (quien controla el correo es el dueño).
- **Registrar el correo de otra persona:** sigue sin crear nada hasta verificar; el último intento reemplaza al anterior, con **su** contraseña. Registrar un correo que ya tiene cuenta no pisa nada: envía un código de restablecer.

**Trade-offs asumidos**
- El presupuesto por email permite que alguien **bloquee a una víctima una hora** fallando a propósito. Se prefiere al riesgo de toma de cuenta; la víctima puede restablecer su contraseña con el código del correo y recuperar el acceso al instante. El límite por IP lo encarece.
- Sin segundo factor para clientes. Para el equipo (owner/admin) se evaluará TOTP antes del piloto.
- Una contraseña filtrada de otro sitio sigue siendo un riesgo; la lista de comunes es corta (no hay una base completa tipo HIBP, que sería un servicio externo).

**Migración 0005** agrega `app_user.password_hash`, `pending_registration.password_hash`, el propósito `reset` y el tipo de intento `login_fail`. Los códigos de ingreso y registros pendientes anteriores se descartan.
