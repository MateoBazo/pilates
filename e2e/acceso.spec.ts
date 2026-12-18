import { expect, test } from '@playwright/test'
import { createCustomer, createStaff } from './db'
import { clearMailbox, latestCode, loginAs, uniqueEmail } from './helpers'

test.describe('registro y acceso', () => {
  test('registrarse exige verificar el correo: la cuenta nace al ingresar el código', async ({
    page,
    context,
  }) => {
    const email = uniqueEmail('nuevo')
    await clearMailbox()
    await page.goto('/registro')
    await page.getByLabel('Nombre completo').fill('Valeria Prueba')
    await page.getByLabel('Correo electrónico').fill(email)
    await page.getByLabel('Celular').fill('71234567')
    await page.getByRole('checkbox').check()
    await page.getByRole('button', { name: 'Enviarme el código' }).click()
    await expect(page.getByRole('heading', { name: 'Confirma tu correo' })).toBeVisible()

    // Mientras no se verifica, no hay sesión: mis-reservas manda a ingresar
    await page.goto('/mis-reservas')
    await expect(page).toHaveURL(/\/ingresar$/)

    const code = await latestCode(email)
    expect(code).toMatch(/^\d{8}$/)
    await page.goto(`/ingresar/codigo?email=${encodeURIComponent(email)}&r=1`)
    await page.getByLabel('Código').fill(code)
    await page.getByRole('button', { name: 'Crear mi cuenta' }).click()
    await expect(page).toHaveURL(/\/mis-reservas/)
    await expect(page.getByText('Créditos disponibles:')).toBeVisible()

    // La cookie es HttpOnly: ningún script de la página puede leerla
    expect(await page.evaluate(() => document.cookie)).not.toContain('pilates_session')
    const cookie = (await context.cookies()).find((c) => c.name.includes('pilates_session'))
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' })
  })

  test('un código incorrecto no da acceso y avisa sin revelar nada', async ({ page }) => {
    const email = uniqueEmail('malo')
    await page.goto('/registro')
    await page.getByLabel('Nombre completo').fill('Persona Mala')
    await page.getByLabel('Correo electrónico').fill(email)
    await page.getByLabel('Celular').fill('71234567')
    await page.getByRole('checkbox').check()
    await page.getByRole('button', { name: 'Enviarme el código' }).click()
    const real = await latestCode(email)
    await page.getByLabel('Código').fill(real === '00000000' ? '11111111' : '00000000')
    await page.getByRole('button', { name: 'Crear mi cuenta' }).click()
    await expect(page.locator('p[role=alert]')).toContainText('incorrecto o ya venció')
    await page.goto('/mis-reservas')
    await expect(page).toHaveURL(/\/ingresar$/)
  })

  test('pedir código para un correo que no existe responde igual que para uno que sí (sin filtrar cuentas)', async ({
    page,
  }) => {
    const seen: string[] = []
    const existing = (await createStaff()).email
    for (const email of [existing, uniqueEmail('fantasma')]) {
      await page.goto('/ingresar')
      await page.getByLabel('Correo electrónico').fill(email)
      await page.getByRole('button', { name: 'Enviarme el código' }).click()
      await expect(page).toHaveURL(/\/ingresar\/codigo/)
      seen.push((await page.getByRole('heading').first().textContent()) ?? '')
    }
    expect(seen[0]).toBe(seen[1])
  })

  test('un cliente no puede entrar al panel del estudio', async ({ page }) => {
    const { email } = await createCustomer({ credits: 1 })
    await loginAs(page, email)
    await expect(page).toHaveURL(/\/mis-reservas/)
    await page.goto('/admin')
    await expect(page).toHaveURL(/\/mis-reservas/)
    await page.goto('/admin/clases/00000000-0000-4000-8000-000000000000')
    await expect(page).toHaveURL(/\/mis-reservas/)
  })

  test('salir cierra la sesión', async ({ page }) => {
    const { email } = await createCustomer({ credits: 1 })
    await loginAs(page, email)
    await expect(page).toHaveURL(/\/mis-reservas/)
    await page.getByRole('button', { name: 'Salir' }).click()
    await page.goto('/mis-reservas')
    await expect(page).toHaveURL(/\/ingresar$/)
  })
})
