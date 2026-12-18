import { expect, test } from '@playwright/test'
import { createClass, createCustomer, createStaff, createStartedClassWithBooking } from './db'
import { loginAs } from './helpers'

test('recepción marca asistió / no vino, puede corregir, y queda a la vista', async ({ page }) => {
  const customer = await createCustomer({ credits: 1, name: 'Asistente Prueba' })
  const classId = await createStartedClassWithBooking(customer.email)
  const desk = await createStaff('front_desk')
  await loginAs(page, desk.email, desk.password)
  await page.goto(`/admin/clases/${classId}`)

  const row = page.getByRole('listitem').filter({ hasText: 'Asistente Prueba' })
  await row.getByRole('button', { name: 'No vino' }).click()
  await expect(page.locator('p[role=status]')).toContainText('Asistencia guardada')
  await expect(row.getByText('No vino', { exact: true }).first()).toBeVisible()
  await expect(row.getByRole('button', { name: 'No vino' })).toBeDisabled()

  // Corrección de un error de marca
  await row.getByRole('button', { name: 'Asistió' }).click()
  await expect(row.getByRole('button', { name: 'Asistió' })).toBeDisabled()
  await expect(row.getByRole('button', { name: 'No vino' })).toBeEnabled()
})

test('el coach puede marcar asistencia', async ({ page }) => {
  const customer = await createCustomer({ credits: 1, name: 'Otra Asistente' })
  const classId = await createStartedClassWithBooking(customer.email)
  const coach = await createStaff('coach')
  await loginAs(page, coach.email, coach.password)
  await page.goto(`/admin/clases/${classId}`)
  await page.getByRole('button', { name: 'Asistió' }).click()
  await expect(page.locator('p[role=status]')).toContainText('Asistencia guardada')
})

test('antes de que empiece la clase no se ofrecen los botones', async ({ page }) => {
  const desk = await createStaff('front_desk')
  const future = await createClass()
  await loginAs(page, desk.email, desk.password)
  await page.goto(`/admin/clases/${future}`)
  await expect(page.getByRole('button', { name: 'Asistió' })).toHaveCount(0)
})
