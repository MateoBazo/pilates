import { expect, test } from '@playwright/test'
import { createCustomer, createStaff, E2E_PASSWORD } from './db'
import { fillRegistration, latestCode, loginAs, logoutNow, uniqueEmail } from './helpers'

const NEW_PASSWORD = 'otra clave larga para probar 7'

test.describe('registro con contraseña y verificación del correo', () => {
  test('la cuenta nace al ingresar el código; después se entra con la contraseña', async ({
    page,
    context,
  }) => {
    const email = uniqueEmail('nuevo')
    await fillRegistration(page, { email, password: E2E_PASSWORD })
    await page.getByRole('button', { name: 'Continuar' }).click()
    await expect(page.getByRole('heading', { name: 'Confirma tu correo' })).toBeVisible()

    // Sin verificar el correo NO hay cuenta: ni sesión ni ingreso con esa contraseña
    await page.goto('/mis-reservas')
    await expect(page).toHaveURL(/\/ingresar$/)
    await page.getByLabel('Correo electrónico').fill(email)
    await page.getByLabel('Contraseña').fill(E2E_PASSWORD)
    await page.getByRole('button', { name: 'Ingresar' }).click()
    await expect(page.locator('p[role=alert]')).toContainText('Correo o contraseña incorrectos')

    const code = await latestCode(email)
    expect(code).toMatch(/^\d{8}$/)
    await page.goto(`/verificar?email=${encodeURIComponent(email)}`)
    await page.getByLabel('Código').fill(code)
    await page.getByRole('button', { name: 'Crear mi cuenta' }).click()
    await expect(page).toHaveURL(/\/mis-reservas/)
    await expect(page.getByText('Créditos disponibles:')).toBeVisible()

    // La cookie es HttpOnly: ningún script de la página puede leerla
    expect(await page.evaluate(() => document.cookie)).not.toContain('pilates_session')
    const cookie = (await context.cookies()).find((c) => c.name.includes('pilates_session'))
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' })

    // Salir y volver a entrar SOLO con la contraseña (sin código)
    await logoutNow(page)
    await loginAs(page, email, E2E_PASSWORD)
    await expect(page).toHaveURL(/\/mis-reservas/)
  })

  test('un código incorrecto no crea la cuenta', async ({ page }) => {
    const email = uniqueEmail('malo')
    await fillRegistration(page, { email, password: E2E_PASSWORD })
    await page.getByRole('button', { name: 'Continuar' }).click()
    const real = await latestCode(email)
    await page.getByLabel('Código').fill(real === '00000000' ? '11111111' : '00000000')
    await page.getByRole('button', { name: 'Crear mi cuenta' }).click()
    await expect(page.locator('p[role=alert]')).toContainText('incorrecto o ya venció')
    await page.goto('/mis-reservas')
    await expect(page).toHaveURL(/\/ingresar$/)
  })

  test('contraseñas distintas, débil o común: se rechaza sin enviar ningún correo', async ({ page }) => {
    const email = uniqueEmail('debil')
    await fillRegistration(page, { email, password: E2E_PASSWORD, password2: 'otra distinta cualquiera' })
    await page.getByRole('button', { name: 'Continuar' }).click()
    await expect(page.locator('p[role=alert]')).toContainText('no coinciden')

    // Pasa la validación del navegador (≥10) pero es una contraseña común: la rechaza el servidor
    await fillRegistration(page, { email, password: 'password123' })
    await page.getByRole('button', { name: 'Continuar' }).click()
    await expect(page.locator('p[role=alert]')).toContainText('no es segura')

    const res = await fetch(`http://localhost:8025/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
    expect(((await res.json()) as { messages: unknown[] }).messages).toHaveLength(0)
  })
})

test.describe('ingreso', () => {
  test('con la contraseña correcta entra directo, sin código', async ({ page }) => {
    const c = await createCustomer({ credits: 1 })
    await loginAs(page, c.email, c.password)
    await expect(page).toHaveURL(/\/mis-reservas/)
  })

  // Las cuentas que `pnpm local:seed` documenta en docs/probar-en-local.md deben funcionar de verdad,
  // también en una base creada ANTES de que existieran las contraseñas.
  test('las cuentas de demostración del seed entran con las contraseñas documentadas', async ({ page }) => {
    await loginAs(page, 'cliente@pilatesbo.local', 'cliente-local-2026')
    await expect(page).toHaveURL(/\/mis-reservas/)
    await logoutNow(page)
    await loginAs(page, 'owner@pilatesbo.local', 'owner-local-2026')
    await expect(page).toHaveURL(/\/admin/)
  })

  test('contraseña equivocada y correo inexistente muestran EXACTAMENTE el mismo mensaje', async ({
    page,
  }) => {
    const c = await createCustomer({ credits: 1 })
    const seen: string[] = []
    for (const [email, password] of [
      [c.email, 'esta no es la contraseña'],
      [uniqueEmail('fantasma'), E2E_PASSWORD],
    ] as const) {
      await page.goto('/ingresar')
      await page.getByLabel('Correo electrónico').fill(email)
      await page.getByLabel('Contraseña').fill(password)
      await page.getByRole('button', { name: 'Ingresar' }).click()
      await expect(page.locator('p[role=alert]')).toBeVisible()
      seen.push((await page.locator('p[role=alert]').textContent()) ?? '')
    }
    expect(seen[0]).toBe('Correo o contraseña incorrectos.')
    expect(seen[0]).toBe(seen[1])
  })

  test('10 contraseñas equivocadas bloquean el ingreso, incluso con la correcta', async ({ page }) => {
    const c = await createCustomer({ credits: 1 })
    for (let i = 0; i < 10; i++) {
      await page.goto('/ingresar')
      await page.getByLabel('Correo electrónico').fill(c.email)
      await page.getByLabel('Contraseña').fill(`intento equivocado ${i}`)
      await page.getByRole('button', { name: 'Ingresar' }).click()
      await expect(page.locator('p[role=alert]')).toContainText('incorrectos')
    }
    await page.goto('/ingresar')
    await page.getByLabel('Correo electrónico').fill(c.email)
    await page.getByLabel('Contraseña').fill(c.password)
    await page.getByRole('button', { name: 'Ingresar' }).click()
    await expect(page.locator('p[role=alert]')).toContainText('Demasiados intentos')
    await page.goto('/mis-reservas')
    await expect(page).toHaveURL(/\/ingresar$/)
  })

  test('un cliente no puede entrar al panel del estudio', async ({ page }) => {
    const c = await createCustomer({ credits: 1 })
    await loginAs(page, c.email, c.password)
    await expect(page).toHaveURL(/\/mis-reservas/)
    await page.goto('/admin')
    await expect(page).toHaveURL(/\/mis-reservas/)
    await page.goto('/admin/clases/00000000-0000-4000-8000-000000000000')
    await expect(page).toHaveURL(/\/mis-reservas/)
  })

  test('salir cierra la sesión', async ({ page }) => {
    const c = await createCustomer({ credits: 1 })
    await loginAs(page, c.email, c.password)
    await logoutNow(page)
    await page.goto('/mis-reservas')
    await expect(page).toHaveURL(/\/ingresar$/)
  })
})

test.describe('crear y recuperar la contraseña', () => {
  test('con el código del correo se cambia la contraseña, la vieja deja de servir y se cierran las otras sesiones', async ({
    page,
    browser,
  }) => {
    const c = await createCustomer({ credits: 1 })
    // Otra sesión abierta en otro dispositivo
    const other = await (await browser.newContext()).newPage()
    await loginAs(other, c.email, c.password)
    await expect(other).toHaveURL(/\/mis-reservas/)

    await page.goto('/recuperar')
    await page.getByLabel('Correo electrónico').fill(c.email)
    await page.getByRole('button', { name: 'Enviarme el código' }).click()
    await expect(page).toHaveURL(/\/recuperar\/codigo/)
    await page.getByLabel('Código').fill(await latestCode(c.email))
    await page.getByLabel('Contraseña nueva').fill(NEW_PASSWORD)
    await page.getByLabel('Repite la contraseña').fill(NEW_PASSWORD)
    await page.getByRole('button', { name: 'Guardar y entrar' }).click()
    await expect(page).toHaveURL(/\/mis-reservas/)

    // La otra sesión quedó cerrada
    await other.goto('/mis-reservas')
    await expect(other).toHaveURL(/\/ingresar$/)
    await other.close()

    // La contraseña vieja ya no sirve; la nueva sí
    await logoutNow(page)
    await page.goto('/ingresar')
    await page.getByLabel('Correo electrónico').fill(c.email)
    await page.getByLabel('Contraseña').fill(c.password)
    await page.getByRole('button', { name: 'Ingresar' }).click()
    await expect(page.locator('p[role=alert]')).toContainText('incorrectos')
    await loginAs(page, c.email, NEW_PASSWORD)
    await expect(page).toHaveURL(/\/mis-reservas/)
  })

  test('una cuenta del equipo creada SIN contraseña la define con el código y entra al panel', async ({
    page,
  }) => {
    const staff = await createStaff('owner', { withPassword: false })
    await page.goto('/ingresar')
    await page.getByLabel('Correo electrónico').fill(staff.email)
    await page.getByLabel('Contraseña').fill(E2E_PASSWORD)
    await page.getByRole('button', { name: 'Ingresar' }).click()
    await expect(page.locator('p[role=alert]')).toContainText('incorrectos') // todavía no tiene contraseña

    await page.goto('/recuperar')
    await page.getByLabel('Correo electrónico').fill(staff.email)
    await page.getByRole('button', { name: 'Enviarme el código' }).click()
    await page.getByLabel('Código').fill(await latestCode(staff.email))
    await page.getByLabel('Contraseña nueva').fill(NEW_PASSWORD)
    await page.getByLabel('Repite la contraseña').fill(NEW_PASSWORD)
    await page.getByRole('button', { name: 'Guardar y entrar' }).click()
    await expect(page).toHaveURL(/\/admin/)
  })

  test('pedir el código responde igual para un correo que existe y uno que no (no filtra cuentas)', async ({
    page,
  }) => {
    const c = await createCustomer({ credits: 1 })
    const seen: string[] = []
    for (const email of [c.email, uniqueEmail('fantasma')]) {
      await page.goto('/recuperar')
      await page.getByLabel('Correo electrónico').fill(email)
      await page.getByRole('button', { name: 'Enviarme el código' }).click()
      await expect(page).toHaveURL(/\/recuperar\/codigo/)
      seen.push((await page.getByRole('heading').first().textContent()) ?? '')
    }
    expect(seen[0]).toBe(seen[1])
  })

  test('una contraseña débil no gasta el código: se corrige y se vuelve a intentar con el mismo', async ({
    page,
  }) => {
    const c = await createCustomer({ credits: 1 })
    await page.goto('/recuperar')
    await page.getByLabel('Correo electrónico').fill(c.email)
    await page.getByRole('button', { name: 'Enviarme el código' }).click()
    const code = await latestCode(c.email)

    await page.getByLabel('Código').fill(code)
    await page.getByLabel('Contraseña nueva').fill('password123')
    await page.getByLabel('Repite la contraseña').fill('password123')
    await page.getByRole('button', { name: 'Guardar y entrar' }).click()
    await expect(page.locator('p[role=alert]')).toContainText('no es segura')

    await page.getByLabel('Código').fill(code)
    await page.getByLabel('Contraseña nueva').fill(NEW_PASSWORD)
    await page.getByLabel('Repite la contraseña').fill(NEW_PASSWORD)
    await page.getByRole('button', { name: 'Guardar y entrar' }).click()
    await expect(page).toHaveURL(/\/mis-reservas/)
  })
})
