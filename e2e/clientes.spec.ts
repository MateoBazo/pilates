import { expect, test } from '@playwright/test'
import { createCustomer, createStaff } from './db'
import { loginAs } from './helpers'

const uniqueName = () => `Zeta${Date.now()}${Math.floor(Math.random() * 1e4)}`

test('recepción busca a un cliente, ve su ficha y NO ve el ajuste de créditos', async ({ page }) => {
  const name = uniqueName()
  await createCustomer({ credits: 3, name })
  const desk = await createStaff('front_desk')
  await loginAs(page, desk.email, desk.password)
  await page.goto('/admin/clientes')
  await page.getByLabel('Buscar por nombre, correo o celular').fill(name.toLowerCase())
  await page.getByRole('button', { name: 'Buscar' }).click()
  await page.getByRole('link', { name }).click()
  await expect(page.getByRole('heading', { name })).toBeVisible()
  await expect(page.getByText('Créditos disponibles:')).toContainText('3')
  await expect(page.getByRole('link', { name: 'Cobrar un paquete' })).toBeVisible()
  await expect(page.getByText('Ajustar créditos a mano')).toHaveCount(0)
})

test('el owner da y quita créditos con motivo; no puede quitar más de los que hay', async ({ page }) => {
  const name = uniqueName()
  await createCustomer({ credits: 2, name })
  const owner = await createStaff('owner')
  await loginAs(page, owner.email, owner.password)
  await page.goto('/admin/clientes')
  await page.getByLabel('Buscar por nombre, correo o celular').fill(name)
  await page.getByRole('button', { name: 'Buscar' }).click()
  await page.getByRole('link', { name }).click()

  const form = page.locator('form').filter({ hasText: 'Guardar ajuste' })
  await form.getByLabel('Cantidad').fill('3')
  await form.getByLabel('Motivo').fill('Regalo por la clase cancelada')
  await form.getByRole('button', { name: 'Guardar ajuste' }).click()
  await expect(page.locator('p[role=status]')).toContainText('Ajuste de créditos guardado')
  await expect(page.getByText('Créditos disponibles:')).toContainText('5')
  await expect(page.getByText('Regalo por la clase cancelada')).toBeVisible()

  await form.getByLabel('Acción').selectOption('remove')
  await form.getByLabel('Cantidad').fill('9')
  await form.getByLabel('Motivo').fill('Corrección de prueba')
  await form.getByRole('button', { name: 'Guardar ajuste' }).click()
  await expect(page.locator('p[role=alert]')).toContainText('No tienes créditos disponibles')
  await expect(page.getByText('Créditos disponibles:')).toContainText('5')
})

test('una búsqueda con comodines no lista a todos y sin resultados lo dice', async ({ page }) => {
  await createCustomer({ credits: 0, name: uniqueName() })
  const desk = await createStaff('front_desk')
  await loginAs(page, desk.email, desk.password)
  await page.goto('/admin/clientes')
  await page.getByLabel('Buscar por nombre, correo o celular').fill('%')
  await page.getByRole('button', { name: 'Buscar' }).click()
  await expect(page.getByText('No encontramos clientes.')).toBeVisible()
  await expect(page.getByText('Resultados para «%»')).toBeVisible()
})

test('un coach y un cliente no entran a clientes', async ({ page }) => {
  const coach = await createStaff('coach')
  await loginAs(page, coach.email, coach.password)
  await page.goto('/admin/clientes')
  await expect(page).toHaveURL(/\/admin$/)
  await page.getByRole('button', { name: 'Salir' }).click()
  await page.waitForURL((url) => url.pathname === '/')

  const c = await createCustomer({ credits: 1 })
  await loginAs(page, c.email, c.password)
  await page.goto('/admin/clientes')
  await expect(page).toHaveURL(/\/mis-reservas/)
})

test('lo que se busca NO queda en la URL (búsqueda por POST)', async ({ page }) => {
  const name = uniqueName()
  await createCustomer({ credits: 0, name })
  const desk = await createStaff('front_desk')
  await loginAs(page, desk.email, desk.password)
  await page.goto('/admin/clientes')
  await page.getByLabel('Buscar por nombre, correo o celular').fill(name)
  await page.getByRole('button', { name: 'Buscar' }).click()
  await expect(page.getByRole('link', { name })).toBeVisible()
  expect(page.url()).not.toContain(name)
  expect(new URL(page.url()).search).toBe('')
})
