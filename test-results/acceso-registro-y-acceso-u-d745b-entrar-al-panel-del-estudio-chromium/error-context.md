# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: acceso.spec.ts >> registro y acceso >> un cliente no puede entrar al panel del estudio
- Location: e2e/acceso.spec.ts:69:3

# Error details

```
Error: expect(page).toHaveURL(expected) failed

Expected pattern: /\/mis-reservas/
Received string:  "http://localhost:3000/admin/clases/00000000-0000-4000-8000-000000000000"
Timeout: 5000ms

Call log:
  - Expect "toHaveURL" with timeout 5000ms
    14 × locator resolved to <html lang="es">…</html>
       - unexpected value "http://localhost:3000/admin/clases/00000000-0000-4000-8000-000000000000"

```

```yaml
- banner:
  - navigation:
    - link "PilatesBO":
      - /url: /
    - link "Clases":
      - /url: /clases
    - link "Mis reservas":
      - /url: /mis-reservas
    - button "Salir"
- main:
  - heading "404" [level=1]
  - heading "This page could not be found." [level=2]
- contentinfo: Por definir · 70000000
- alert
```

# Test source

```ts
  1  | import { expect, test } from '@playwright/test'
  2  | import { createCustomer, createStaff } from './db'
  3  | import { clearMailbox, latestCode, loginAs, uniqueEmail } from './helpers'
  4  | 
  5  | test.describe('registro y acceso', () => {
  6  |   test('registrarse exige verificar el correo: la cuenta nace al ingresar el código', async ({
  7  |     page,
  8  |     context,
  9  |   }) => {
  10 |     const email = uniqueEmail('nuevo')
  11 |     await clearMailbox()
  12 |     await page.goto('/registro')
  13 |     await page.getByLabel('Nombre completo').fill('Valeria Prueba')
  14 |     await page.getByLabel('Correo electrónico').fill(email)
  15 |     await page.getByLabel('Celular').fill('71234567')
  16 |     await page.getByRole('checkbox').check()
  17 |     await page.getByRole('button', { name: 'Enviarme el código' }).click()
  18 |     await expect(page.getByRole('heading', { name: 'Confirma tu correo' })).toBeVisible()
  19 | 
  20 |     // Mientras no se verifica, no hay sesión: mis-reservas manda a ingresar
  21 |     await page.goto('/mis-reservas')
  22 |     await expect(page).toHaveURL(/\/ingresar$/)
  23 | 
  24 |     const code = await latestCode(email)
  25 |     expect(code).toMatch(/^\d{8}$/)
  26 |     await page.goto(`/ingresar/codigo?email=${encodeURIComponent(email)}&r=1`)
  27 |     await page.getByLabel('Código').fill(code)
  28 |     await page.getByRole('button', { name: 'Crear mi cuenta' }).click()
  29 |     await expect(page).toHaveURL(/\/mis-reservas/)
  30 |     await expect(page.getByText('Créditos disponibles:')).toBeVisible()
  31 | 
  32 |     // La cookie es HttpOnly: ningún script de la página puede leerla
  33 |     expect(await page.evaluate(() => document.cookie)).not.toContain('pilates_session')
  34 |     const cookie = (await context.cookies()).find((c) => c.name.includes('pilates_session'))
  35 |     expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' })
  36 |   })
  37 | 
  38 |   test('un código incorrecto no da acceso y avisa sin revelar nada', async ({ page }) => {
  39 |     const email = uniqueEmail('malo')
  40 |     await page.goto('/registro')
  41 |     await page.getByLabel('Nombre completo').fill('Persona Mala')
  42 |     await page.getByLabel('Correo electrónico').fill(email)
  43 |     await page.getByLabel('Celular').fill('71234567')
  44 |     await page.getByRole('checkbox').check()
  45 |     await page.getByRole('button', { name: 'Enviarme el código' }).click()
  46 |     const real = await latestCode(email)
  47 |     await page.getByLabel('Código').fill(real === '00000000' ? '11111111' : '00000000')
  48 |     await page.getByRole('button', { name: 'Crear mi cuenta' }).click()
  49 |     await expect(page.locator('p[role=alert]')).toContainText('incorrecto o ya venció')
  50 |     await page.goto('/mis-reservas')
  51 |     await expect(page).toHaveURL(/\/ingresar$/)
  52 |   })
  53 | 
  54 |   test('pedir código para un correo que no existe responde igual que para uno que sí (sin filtrar cuentas)', async ({
  55 |     page,
  56 |   }) => {
  57 |     const seen: string[] = []
  58 |     const existing = (await createStaff()).email
  59 |     for (const email of [existing, uniqueEmail('fantasma')]) {
  60 |       await page.goto('/ingresar')
  61 |       await page.getByLabel('Correo electrónico').fill(email)
  62 |       await page.getByRole('button', { name: 'Enviarme el código' }).click()
  63 |       await expect(page).toHaveURL(/\/ingresar\/codigo/)
  64 |       seen.push((await page.getByRole('heading').first().textContent()) ?? '')
  65 |     }
  66 |     expect(seen[0]).toBe(seen[1])
  67 |   })
  68 | 
  69 |   test('un cliente no puede entrar al panel del estudio', async ({ page }) => {
  70 |     const { email } = await createCustomer({ credits: 1 })
  71 |     await loginAs(page, email)
  72 |     await expect(page).toHaveURL(/\/mis-reservas/)
  73 |     await page.goto('/admin')
  74 |     await expect(page).toHaveURL(/\/mis-reservas/)
  75 |     await page.goto('/admin/clases/00000000-0000-4000-8000-000000000000')
> 76 |     await expect(page).toHaveURL(/\/mis-reservas/)
     |                        ^ Error: expect(page).toHaveURL(expected) failed
  77 |   })
  78 | 
  79 |   test('salir cierra la sesión', async ({ page }) => {
  80 |     const { email } = await createCustomer({ credits: 1 })
  81 |     await loginAs(page, email)
  82 |     await expect(page).toHaveURL(/\/mis-reservas/)
  83 |     await page.getByRole('button', { name: 'Salir' }).click()
  84 |     await page.goto('/mis-reservas')
  85 |     await expect(page).toHaveURL(/\/ingresar$/)
  86 |   })
  87 | })
  88 | 
```