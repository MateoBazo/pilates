import { expect, type Page, test } from '@playwright/test'
import { createClass, createCustomer, createStaff, E2E_PASSWORD } from './db'
import { fillRegistration, latestCode, loginAs, reserveClass } from './helpers'

const credits = async (page: Page) =>
  Number((await page.locator('strong.tabular-nums').first().textContent()) ?? 'NaN')

test.describe.configure({ mode: 'serial' })

test('reservar una camilla descuenta un crédito y cancelar con tiempo lo devuelve', async ({ page }) => {
  const { email, password } = await createCustomer({ credits: 5, name: 'Cliente E2E' })
  await loginAs(page, email, password)
  await expect(page).toHaveURL(/\/mis-reservas/)
  const before = await credits(page)
  expect(before).toBeGreaterThan(0)

  await reserveClass(page, await createClass())
  await page.goto('/mis-reservas')
  expect(await credits(page)).toBe(before - 1)

  await page.getByRole('button', { name: 'Cancelar' }).first().click()
  await expect(page.getByRole('status')).toContainText('Reserva cancelada')
  expect(await credits(page)).toBe(before)
})

test('una camilla reservada aparece ocupada para todos, incluso anónimos, sin datos personales', async ({
  page,
  browser,
}) => {
  const { email, password } = await createCustomer({ credits: 5, name: 'Cliente E2E' })
  await loginAs(page, email, password)
  const id = await createClass()
  await reserveClass(page, id)

  const anon = await (await browser.newContext()).newPage()
  await anon.goto(`/clases/${id}`)
  await expect(anon.getByText('Ocupada', { exact: true })).toHaveCount(1)
  await expect(anon.getByText(/Cliente E2E/)).toHaveCount(0)
  // Sin sesión se puede mirar el plano, pero no hay forma de reservar desde el paso de la camilla
  await expect(anon.getByRole('button', { name: /Reservar|Confirmar/ })).toHaveCount(0)
  await anon.close()

  await page.goto('/mis-reservas')
  await page.getByRole('button', { name: 'Cancelar' }).first().click()
  await expect(page.getByRole('status')).toContainText('Reserva cancelada')
})

test('el estudio cancela la clase: ve a los asistentes y los créditos se devuelven', async ({
  page,
  browser,
}) => {
  // 1) El cliente reserva
  const { email, password } = await createCustomer({ credits: 5, name: 'Cliente E2E' })
  await loginAs(page, email, password)
  const before = await credits(page)
  const id = await createClass()
  await reserveClass(page, id)
  await page.goto('/mis-reservas')
  expect(await credits(page)).toBe(before - 1)

  // 2) El owner ve al asistente y cancela la clase
  const staff = await (await browser.newContext()).newPage()
  const owner = await createStaff()
  await loginAs(staff, owner.email, owner.password)
  await expect(staff).toHaveURL(/\/admin/)
  await staff.goto(`/admin/clases/${id}`)
  await expect(staff.getByText('Cliente E2E')).toBeVisible()
  await staff.getByLabel('Motivo (se guarda)').fill('Prueba E2E')
  await staff.getByRole('button', { name: 'Cancelar clase y devolver créditos' }).click()
  await expect(staff).toHaveURL(/\/admin\?ok=session-cancelled/)
  await staff.close()

  // 3) El cliente recupera el crédito y la clase figura cancelada
  await page.goto('/mis-reservas')
  expect(await credits(page)).toBe(before)
  await expect(page.getByText('Clase cancelada').first()).toBeVisible()
  // Una clase cancelada ya no se puede elegir: el asistente vuelve al paso 1 y no ofrece camillas
  await page.goto(`/?clase=${id}#reservar`)
  await expect(page.getByRole('region', { name: 'Paso 1: día y hora' })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Elegir Camilla/ })).toHaveCount(0)
})

test('sin créditos no se puede reservar y se explica por qué', async ({ page }) => {
  // Cuenta nueva (sin créditos): se crea por el flujo normal de registro
  const email = `sincred-${Date.now()}@e2e.local`
  await fillRegistration(page, { email, name: 'Sin Creditos', password: E2E_PASSWORD })
  await page.getByRole('button', { name: 'Continuar' }).click()
  await page.getByLabel('Código').fill(await latestCode(email))
  await page.getByRole('button', { name: 'Crear mi cuenta' }).click()
  await expect(page).toHaveURL(/\/mis-reservas/)

  await page.goto(`/?clase=${await createClass()}#reservar`)
  await page
    .getByRole('link', { name: /^Elegir Camilla/ })
    .first()
    .click()
  await expect(page.getByText('No tienes créditos')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Confirmar reserva' })).toHaveCount(0)
})
