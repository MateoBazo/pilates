import { expect, type Page, test } from '@playwright/test'
import { createClass, createCustomer, createStaff } from './db'
import { latestCode, loginAs } from './helpers'

const credits = async (page: Page) =>
  Number((await page.locator('strong.tabular-nums').first().textContent()) ?? 'NaN')

test.describe.configure({ mode: 'serial' })

test('reservar una camilla descuenta un crédito y cancelar con tiempo lo devuelve', async ({ page }) => {
  const { email } = await createCustomer({ credits: 5, name: 'Cliente E2E' })
  await loginAs(page, email)
  await expect(page).toHaveURL(/\/mis-reservas/)
  const before = await credits(page)
  expect(before).toBeGreaterThan(0)

  await page.goto(`/clases/${await createClass()}`)
  await page
    .getByRole('button', { name: /Reservar Camilla/ })
    .first()
    .click()
  await expect(page).toHaveURL(/\/mis-reservas\?ok=reserved/)
  await expect(page.getByRole('status')).toContainText('Reserva confirmada')
  expect(await credits(page)).toBe(before - 1)

  await page.getByRole('button', { name: 'Cancelar' }).first().click()
  await expect(page.getByRole('status')).toContainText('Reserva cancelada')
  expect(await credits(page)).toBe(before)
})

test('una camilla reservada aparece ocupada para todos, incluso anónimos, sin datos personales', async ({
  page,
  browser,
}) => {
  const { email } = await createCustomer({ credits: 5, name: 'Cliente E2E' })
  await loginAs(page, email)
  const id = await createClass()
  await page.goto(`/clases/${id}`)
  await page
    .getByRole('button', { name: /Reservar Camilla/ })
    .first()
    .click()
  await expect(page).toHaveURL(/ok=reserved/)

  const anon = await (await browser.newContext()).newPage()
  await anon.goto(`/clases/${id}`)
  await expect(anon.getByText('Ocupada', { exact: true })).toHaveCount(1)
  await expect(anon.getByText(/Cliente E2E/)).toHaveCount(0)
  await expect(anon.getByText('Para reservar necesitas una cuenta')).toBeVisible()
  await expect(anon.getByRole('button', { name: /Reservar/ })).toHaveCount(0)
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
  const { email } = await createCustomer({ credits: 5, name: 'Cliente E2E' })
  await loginAs(page, email)
  const before = await credits(page)
  const id = await createClass()
  await page.goto(`/clases/${id}`)
  await page
    .getByRole('button', { name: /Reservar Camilla/ })
    .first()
    .click()
  await expect(page).toHaveURL(/ok=reserved/)
  expect(await credits(page)).toBe(before - 1)

  // 2) El owner ve al asistente y cancela la clase
  const staff = await (await browser.newContext()).newPage()
  await loginAs(staff, (await createStaff()).email)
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
  await page.goto(`/clases/${id}`)
  await expect(page.getByText('Esta clase fue cancelada.').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /Reservar/ })).toHaveCount(0)
})

test('sin créditos no se puede reservar y se explica por qué', async ({ page }) => {
  // Cuenta nueva (sin créditos): se crea por el flujo normal de registro
  const email = `sincred-${Date.now()}@e2e.local`
  await page.goto('/registro')
  await page.getByLabel('Nombre completo').fill('Sin Creditos')
  await page.getByLabel('Correo electrónico').fill(email)
  await page.getByLabel('Celular').fill('71111111')
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Enviarme el código' }).click()
  await page.getByLabel('Código').fill(await latestCode(email))
  await page.getByRole('button', { name: 'Crear mi cuenta' }).click()
  await expect(page).toHaveURL(/\/mis-reservas/)

  await page.goto(`/clases/${await createClass()}`)
  await expect(page.getByText('Compra un paquete en recepción')).toBeVisible()
  await expect(page.getByRole('button', { name: /Reservar Camilla/ })).toHaveCount(0)
})
