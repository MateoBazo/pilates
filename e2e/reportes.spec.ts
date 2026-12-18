import { expect, test } from '@playwright/test'
import { createCustomer, createStaff } from './db'
import { loginAs } from './helpers'

test('el owner ve ingresos del mes tras cobrar un paquete, y los presets funcionan', async ({ page }) => {
  const customer = await createCustomer({ credits: 0 })
  const owner = await createStaff('owner')
  await loginAs(page, owner.email, owner.password)

  await page.goto('/admin/cobros')
  await page.getByLabel('Correo del cliente').fill(customer.email)
  await page.getByRole('button', { name: 'Buscar' }).click()
  await page
    .locator('form')
    .filter({ hasText: 'Pack 4 clases' })
    .getByRole('button', { name: /Cobrar/ })
    .click()
  await expect(page.locator('p[role=status]')).toContainText('Cobro registrado')

  await page.goto('/admin/reportes')
  await expect(page.getByRole('heading', { name: 'Reportes' })).toBeVisible()
  const income = page.locator('p', { hasText: 'Ingresos' }).first().locator('xpath=following-sibling::p[1]')
  await expect(income).not.toHaveText('Bs 0')
  await expect(page.getByText('Ingresos por método')).toBeVisible()
  await expect(page.getByText(/Efectivo · \d+ pagos?/)).toBeVisible()

  await page.getByRole('link', { name: 'Últimos 7 días' }).click()
  await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/)
  await expect(page.getByText('Ingresos por método')).toBeVisible()
})

test('un período inválido muestra un aviso y no rompe la página', async ({ page }) => {
  const owner = await createStaff('owner')
  await loginAs(page, owner.email, owner.password)
  await page.goto('/admin/reportes?from=2026-05-10&to=2026-05-01')
  await expect(page.locator('p[role=alert]')).toBeVisible()
  await page.goto('/admin/reportes?from=2000-01-01&to=2026-05-01')
  await expect(page.locator('p[role=alert]')).toBeVisible()
  await page.goto('/admin/reportes?from=cualquier-cosa&to=otra')
  await expect(page.getByRole('heading', { name: 'Reportes' })).toBeVisible() // vuelve al mes actual
})

test('recepción y coach no ven reportes', async ({ page }) => {
  for (const role of ['front_desk', 'coach'] as const) {
    const staff = await createStaff(role)
    await loginAs(page, staff.email, staff.password)
    await page.goto('/admin/reportes')
    await expect(page).toHaveURL(/\/admin$/)
    await expect(page.getByRole('link', { name: 'Reportes' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Salir' }).click()
    await page.waitForURL((url) => url.pathname === '/')
  }
})
