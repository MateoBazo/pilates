# ADR-0007 — Pantallas de acceso: página propia, sencilla y con destino

- **Estado:** aceptado
- **Fecha:** 2026-12-19

## Contexto
Había que renovar el ingreso: sencillo pero moderno. Se evaluó si conviene una **ventana emergente** o una **página propia**. La literatura de UX (guías de Smashing, web.dev, Alphonso Labs, WooCommerce) coincide en lo esencial: una ventana sirve para interrupciones cortas y de un solo paso; una página propia, cuando el acceso es un recorrido con recuperación de contraseña, códigos y errores que explicar. De los estudios concretos (Mindbody, Glofox, Momence…) casi no hay datos públicos del diseño de su acceso: las plataformas ofrecen widgets embebidos, y muchos estudios terminan en una página de la plataforma; no se pudo verificar un patrón común, así que la decisión se apoya en las guías y en nuestro propio flujo.

## Decisión
- **Página propia** (`/ingresar`, `/registro`, `/verificar`, `/recuperar`), no ventana emergente: nuestro acceso tiene contraseña, código de 8 dígitos por correo, recuperación y mensajes de error por código; todo eso funciona con formularios del servidor, sin JavaScript obligatorio, y evita los problemas de foco y accesibilidad de un modal.
- **Marco compartido** (`AuthShell`): en escritorio, panel con la foto, la marca y tres beneficios a la izquierda y el formulario a la derecha; en celular, solo el formulario. Campos altos (48 px, 16 px de letra para que iOS no haga zoom), etiqueta arriba, botón de ancho completo.
- **Detalles de formulario:** «Mostrar/Ocultar» contraseña; autocompletado correcto (`username`, `current-password`, `new-password`, `one-time-code`) para gestores de contraseñas; teclado de correo/teléfono/numérico en el celular; se puede pegar; el botón muestra «Ingresando…» y no admite un segundo envío.
- **Volver a donde ibas (`next`):** si la persona venía de una clase (horarios, la propia clase o una reserva sin sesión), `/ingresar?next=/clases/<id>` muestra por qué se pide ingresar y, al terminar —ingresar, o crear la cuenta y confirmar el correo—, vuelve a esa clase. Solo se acepta `/clases/<uuid>` (lista cerrada, `lib/next-path.ts`); cualquier otra cosa se ignora (sin redirecciones abiertas). El personal siempre va a su panel.
- Las contraseñas siguen viajando solo en el cuerpo del formulario; el destino es una ruta pública sin datos personales.

## Consecuencias
- (+) Quien entra desde un horario ya no pierde la clase que quería.
- (+) Las cuatro pantallas de acceso se ven y se comportan igual.
- (−) Sin ingreso social ni passkeys (ADR de autenticación propia: sin servicios externos). Los passkeys serían una mejora futura.
- (−) La recuperación de contraseña no arrastra `next` (flujo poco frecuente).
