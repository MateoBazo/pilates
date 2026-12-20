# Probar el sistema en tu computadora

Todo corre en local: base de datos, correo falso y la web. Nada sale a internet.

## Requisitos
Docker Desktop abierto, Node 22+ y `pnpm install`.

## Primera vez
```bash
pnpm local:up      # Postgres + buzón de correo (crea .env.local)
pnpm local:seed    # tablas, 10 camillas, horarios, clases de las próximas 3 semanas y usuarios de prueba
pnpm dev           # la web en http://localhost:3000
```
El buzón donde "llegan" los códigos: **http://localhost:8025**

## Usuarios de prueba (solo existen en tu base local)
| Quién | Correo | Contraseña |
|---|---|---|
| Owner (panel del estudio) | `owner@pilatesbo.local` | `owner-local-2026` |
| Cliente con 8 créditos | `cliente@pilatesbo.local` | `cliente-local-2026` |
| Cliente nuevo | el que quieras (/registro) | la que elijas (mín. 10 caracteres) |

## Qué probar
0. **Página principal**: abre http://localhost:3000. Sin sesión ves el hero, los horarios de la semana (con un aviso de que reservar requiere cuenta), clases, equipo, paquetes, preguntas y contacto. Cada clase te lleva a ingresar. Con sesión de cliente, cada clase te lleva a elegir camilla. En el celular el menú se abre con el botón de arriba a la derecha.
0b. **Movimiento**: baja por la página con la rueda: los títulos se escriben, las fotos de los pilares se dibujan, los pasos y las camillas se arman, los rayos de la franja amarilla se encienden uno a uno y el menú subraya la sección que lees. Activa «Reducir movimiento» en tu sistema y recarga: todo queda quieto (solo se funde). Entra a `/ingresar`: el pie va siempre al fondo de la pantalla.
0d. **Reservar en la portada**: en «Horarios» elige un día y una hora (paso 1), luego tu camilla (paso 2) y confirma (paso 3); al final aparece «Tu reserva ya está confirmada» con el botón de WhatsApp. Prueba el botón «atrás» del navegador en cada paso: vuelve al paso anterior, nunca a otra página. Sin sesión puedes llegar al paso 3; ahí te pide ingresar y vuelves con la misma camilla.
0c. **Ingreso**: abre `/ingresar` (escritorio: panel con foto a la izquierda; celular: solo el formulario). Prueba «Mostrar» en la contraseña. Sin sesión, toca una clase en los horarios de la portada: llegas a ingresar con el aviso «Ingresa para continuar con tu reserva» y, al entrar (o al crear la cuenta y confirmar el correo), vuelves a esa clase.
1. **Registro**: crea una cuenta con una contraseña tuya. Verifica que *sin* ingresar el código del buzón no puedes entrar, que un código mal puesto se rechaza y que con el correcto la cuenta se crea y quedas dentro.
2. **Ingreso**: entra con correo y contraseña (no pide código). Prueba una contraseña equivocada y un correo que no existe: el mensaje debe ser idéntico. Con 10 fallos seguidos se bloquea una hora (o restablece la contraseña).
3. **Recuperar contraseña** (`/recuperar`): pide el código, léelo en el buzón y define una nueva. La vieja deja de servir y se cierran las sesiones abiertas en otros navegadores.
4. **Reservar**: entra como cliente, abre una clase, elige una camilla. Los créditos bajan en 1. Prueba reservar la misma camilla desde otra ventana.
5. **Cancelar**: desde "Mis reservas". Con más de 6 horas de anticipación el crédito vuelve; con menos, no.
6. **Panel**: entra como owner: el **Resumen** muestra indicadores (hoy y 30 días contra los 30 anteriores), clases de hoy, gráficos de 14 días y «Requiere atención» (asistencia sin marcar, clases casi vacías, créditos por vencer, clientes que no reservan). Prueba el menú lateral (en celular son pestañas) y entra como recepción o coach: ven menos cosas. En «Agenda» → clase ves quién asiste. "Cancelar esta clase" devuelve los créditos a todos.
7. **WhatsApp**: reserva una clase como cliente: aparece «Tu reserva ya está confirmada» con el botón verde «Avisar al estudio por WhatsApp». Al tocarlo abre el chat con el número del estudio y el mensaje ya escrito (con tu nombre, la clase, la hora y la camilla). La reserva vale aunque no lo mandes. En «Próximas», cada reserva tiene su botón. El número sale de `studios/<estudio>/content.es.json` (`contact.whatsapp`).
8. **Asistencia**: entra a una clase que ya empezó (en el panel) y marca «Asistió» / «No vino» en cada persona; prueba corregir una marca. Antes de la hora de inicio los botones no aparecen. «No vino» no devuelve el crédito.
9. **Cobros** (entra como owner → «Cobros»): busca `cliente@pilatesbo.local`, cobra un paquete (elige efectivo, transferencia o QR) y mira que los créditos suban. Luego anula ese pago con un motivo: los créditos vuelven a bajar. Si el cliente ya usó un crédito de ese paquete, no deja anular.
10. **Horarios** (owner → «Horarios»): crea un horario semanal, toca «Generar clases» y mira que aparezcan en `/clases`; reserva una con un cliente y luego retira el horario: las clases sin reservas se cancelan y la que tiene tu reserva sigue en pie (te avisa cuántas). Prueba también una clase suelta.
11. **Clientes** («Clientes»): busca a `cliente@pilatesbo.local` por nombre o correo y abre su ficha: créditos, lotes con vencimiento, reservas, pagos y movimientos. Como owner, usa «Ajustar créditos a mano»: da 2 con un motivo y quita 1; prueba quitar más de los que hay. Recepción ve la ficha pero no el ajuste.
12. **Reportes** (owner → «Reportes»): mira ingresos por método, créditos vendidos, ocupación y asistencia del mes; cambia el rango o usa «Últimos 7 días». Cobra un paquete y anula otro: el anulado no suma a los ingresos y aparece como «pagos anulados». Recepción y coach no ven esta pantalla.
13. Sin sesión, `/mis-reservas` y `/admin` te mandan a ingresar. Un cliente no puede abrir `/admin`.

## Comandos útiles
| Comando | Qué hace |
|---|---|
| `pnpm local:seed` | repetible: no duplica nada; agrega las clases nuevas del calendario |
| `pnpm local:down` / `pnpm local:up` | apaga / enciende (los datos se conservan) |
| `pnpm local:reset` | apaga y **borra** todos los datos locales |
| `pnpm test:e2e` | las pruebas de navegador (39 casos) contra tu entorno local |
| `pnpm verify` | todo el control de calidad (necesita Docker abierto) |

## Lo que todavía NO existe
- **Venta de paquetes**: la recepción aún no puede cargar créditos desde la web (pago manual, siguiente fase). Hoy los créditos del cliente de prueba vienen del seed.
- Cuentas del equipo creadas por el owner desde la web (hoy: `pnpm studio:owner`; esa persona define su contraseña en `/recuperar`).
- Marcar asistencia, reportes, edición de horarios desde el panel (hoy se definen en el seed).
- Los límites por IP solo se activan detrás de un proxy (`TRUST_PROXY=true`); en local solo aplican los límites por correo.
