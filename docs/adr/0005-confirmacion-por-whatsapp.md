# ADR-0005 — Confirmación de reservas por WhatsApp (click-to-chat)

- **Estado:** aceptado
- **Fecha:** 2026-12-18

## Contexto
Se planeó avisar por correo (bandeja de salida, PR #17, cerrado sin mergear). El equipo decidió que el canal natural del estudio es **WhatsApp**: al reservar, la persona le avisa al número del estudio.

## Decisión
- Tras reservar, `/mis-reservas` muestra «Tu reserva ya está confirmada» con un botón **«Avisar al estudio por WhatsApp»**; cada reserva próxima tiene además su botón «Avisar por WhatsApp».
- El botón es un enlace **wa.me** (click-to-chat): abre el chat del estudio con el mensaje **ya escrito** (nombre, clase, día y hora en la zona del estudio, camilla); la persona solo toca «enviar». **Sin API, sin cuenta de empresa, sin servicio de terceros, sin costo**, coherente con la regla de no depender de servicios externos.
- **La reserva queda confirmada al instante**: camilla y crédito se toman en el momento. El WhatsApp es un aviso al estudio, no una condición; si la persona no lo manda, la reserva sigue valiendo. (Se descartó el modelo «pendiente hasta que recepción confirme»: bloquea camillas y suma trabajo manual.)
- El número sale de la configuración del estudio (`content.contact.whatsapp`); se normaliza a solo dígitos y se valida (8–15). El texto se codifica entero (`encodeURIComponent`): nada de lo que contenga puede salirse del parámetro `text` ni agregar otros. El enlace abre en pestaña nueva con `rel="noopener noreferrer"`.
- La tarjeta posterior a reservar solo aparece si el `?b=<id>` de la URL es una reserva próxima **propia**; un id ajeno o inventado no muestra nada. El id es un UUID opaco, no un dato personal.

## Consecuencias
- (+) Cero infraestructura, cero costo y el estudio recibe los avisos donde ya trabaja.
- (−) El aviso depende de que la persona toque «enviar»: el estudio **no** tiene garantía de enterarse de cada reserva por este canal. Mientras tanto la lista de asistentes del panel es la fuente de verdad.
- (−) No hay recordatorios automáticos ni avisos de cancelación del estudio hacia el cliente. Eso requiere la API de WhatsApp Business (post-MVP, `modules.whatsappReminders`) o la bandeja de salida de la rama `feat/correos`, que se conserva.
- Los correos siguen existiendo solo para el código de verificación y la recuperación de contraseña.
