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

## Usuarios de prueba
| Quién | Correo | Cómo entra |
|---|---|---|
| Owner (panel del estudio) | `owner@pilatesbo.local` | pide código en /ingresar y lo lees en el buzón |
| Cliente con 8 créditos | `cliente@pilatesbo.local` | igual |
| Cliente nuevo | el que quieras | /registro → código del buzón → la cuenta se crea |

## Qué probar
1. **Registro**: crea una cuenta. Verifica que *sin* ingresar el código no puedes entrar y que con un código mal puesto te lo rechaza.
2. **Reservar**: entra como cliente, abre una clase, elige una camilla. Los créditos bajan en 1. Prueba reservar la misma camilla desde otra ventana.
3. **Cancelar**: desde "Mis reservas". Con más de 6 horas de anticipación el crédito vuelve; con menos, no.
4. **Panel**: entra como owner → clase → ves quién asiste. "Cancelar esta clase" devuelve los créditos a todos.
5. **Seguridad del código**: falla el código 5 veces seguidas → se bloquea ese código; a los 10 fallos en una hora ni el correcto funciona (espera 1 h o `pnpm local:reset`).
6. Sin sesión, `/mis-reservas` y `/admin` te mandan a ingresar. Un cliente no puede abrir `/admin`.

## Comandos útiles
| Comando | Qué hace |
|---|---|
| `pnpm local:seed` | repetible: no duplica nada; agrega las clases nuevas del calendario |
| `pnpm local:down` / `pnpm local:up` | apaga / enciende (los datos se conservan) |
| `pnpm local:reset` | apaga y **borra** todos los datos locales |
| `pnpm test:e2e` | las pruebas de navegador (9 casos) contra tu entorno local |
| `pnpm verify` | todo el control de calidad (necesita Docker abierto) |

## Lo que todavía NO existe
- **Venta de paquetes**: la recepción aún no puede cargar créditos desde la web (pago manual, siguiente fase). Hoy los créditos del cliente de prueba vienen del seed.
- Marcar asistencia, reportes, edición de horarios desde el panel (hoy se definen en el seed).
- Los límites por IP solo se activan detrás de un proxy (`TRUST_PROXY=true`); en local solo aplican los límites por correo.
