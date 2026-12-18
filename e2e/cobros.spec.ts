import { expect, test } from '@playwright/test'
import { createCustomer, createStaff } from './db'
import { loginAs } from './helpers'

async function search(page: import('@playwright/test').Page, email: string) {
  await page.goto('/admin/cobros')
  await page.getByLabel('Correo del cliente').fill(email)
  await page.getByRole('button', { name: 'Buscar' }).click()
}

test('recepción cobra un paquete y los créditos se acreditan; el cliente los ve', async ({
  page,
  browser,
}) => {
  const customer = await createCustomer({ credits: 0, name: 'Clienta Cobro' })
  const desk = await createStaff('front_desk')
  await loginAs(page, desk.email, desk.password)

  await search(page, customer.email)
  await expect(page.getByText('Clienta Cobro')).toBeVisible()
  await expect(page.getByText('Créditos disponibles:')).toContainText('0')
  // El correo del cliente no viaja en la URL
  expect(page.url()).not.toContain('e2e.local')

  const card = page.locator('form').filter({ hasText: 'Pack 4 clases' })
  await card.getByLabel('Cómo pagó').selectOption('transfer')
  await card.getByLabel('Referencia (opcional)').fill('TRX-777')
  await card.getByRole('button', { name: /Cobrar Bs 280/ }).click()
  await expect(page.locator('p[role=status]')).toContainText('Cobro registrado')
  await expect(page.getByText('Créditos disponibles:')).toContainText('4')
  await expect(page.getByText('TRX-777')).toBeVisible()

  // Recepción no puede anular (solo admin/owner)
  await expect(page.getByRole('button', { name: 'Anular' })).toHaveCount(0)

  // El cliente ve sus créditos al ingresar
  const ctx = await browser.newContext()
  const cp = await ctx.newPage()
  await loginAs(cp, customer.email, customer.password)
  await expect(cp.getByText('Créditos disponibles:')).toContainText('4')
  // y no puede abrir la pantalla de cobros
  await cp.goto('/admin/cobros')
  await expect(cp).toHaveURL(/\/mis-reservas/)
  await ctx.close()
})

test('el owner anula un pago por error y los créditos se retiran', async ({ page }) => {
  const customer = await createCustomer({ credits: 0 })
  const owner = await createStaff('owner')
  await loginAs(page, owner.email, owner.password)
  await search(page, customer.email)
  const card = page.locator('form').filter({ hasText: 'Clase suelta' })
  await card.getByRole('button', { name: /Cobrar/ }).click()
  await expect(page.getByText('Créditos disponibles:')).toContainText('1')

  await page.getByLabel('Motivo de la anulación').fill('Cobré al cliente equivocado')
  await page.getByRole('button', { name: 'Anular' }).click()
  await expect(page.locator('p[role=status]')).toContainText('Pago anulado')
  await expect(page.getByText('Créditos disponibles:')).toContainText('0')
  await expect(page.getByText('Anulado', { exact: false }).last()).toBeVisible()
})

test('un correo sin cuenta muestra un aviso claro', async ({ page }) => {
  const desk = await createStaff('front_desk')
  await loginAs(page, desk.email, desk.password)
  await search(page, 'nadie-existe@e2e.local')
  await expect(page.locator('p[role=alert]')).toContainText('No hay ningún cliente')
})

test('un coach no entra a cobros', async ({ page }) => {
  const coach = await createStaff('coach')
  await loginAs(page, coach.email, coach.password)
  await page.goto('/admin/cobros')
  await expect(page).toHaveURL(/\/admin$/)
})
