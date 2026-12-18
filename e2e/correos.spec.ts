import { expect, test } from '@playwright/test'
import { createClass, createCustomer, createStaff } from './db'
import { countEmails, loginAs, waitForEmail } from './helpers'

test.describe.configure({ mode: 'serial' })
// Los avisos salen en la siguiente pasada del worker (cada 15 s): estos tests esperan correos reales.
test.setTimeout(150_000)

test('reservar y cancelar envían sus correos al cliente (sin que la reserva dependa del correo)', async ({
  page,
}) => {
  const customer = await createCustomer({ credits: 3, name: 'Clienta Correos' })
  await loginAs(page, customer.email, customer.password)
  await page.goto(`/clases/${await createClass()}`)
  await page
    .getByRole('button', { name: /Reservar Camilla/ })
    .first()
    .click()
  await expect(page).toHaveURL(/\/mis-reservas\?ok=reserved/) // la reserva responde YA, sin esperar al correo

  const confirmed = await waitForEmail(customer.email, /^Reserva confirmada:/)
  expect(confirmed.text).toContain('Hola Clienta Correos,')
  expect(confirmed.text).toContain('Camilla:')

  await page.getByRole('button', { name: 'Cancelar' }).first().click()
  await expect(page.locator('p[role=status]')).toContainText('Reserva cancelada')
  const cancelled = await waitForEmail(customer.email, /^Reserva cancelada:/)
  expect(cancelled.text).toContain('crédito fue devuelto')

  // Cada hecho avisa UNA sola vez, aunque el worker pase varias veces
  await page.waitForTimeout(16_000) // más de una pasada completa del worker
  expect(await countEmails(customer.email, /^Reserva confirmada:/)).toBe(1)
  expect(await countEmails(customer.email, /^Reserva cancelada:/)).toBe(1)
})

test('recepción cobra un paquete y el cliente recibe su comprobante por correo', async ({ page }) => {
  const customer = await createCustomer({ credits: 0, name: 'Clienta Pago' })
  const desk = await createStaff('front_desk')
  await loginAs(page, desk.email, desk.password)
  await page.goto('/admin/cobros')
  await page.getByLabel('Correo del cliente').fill(customer.email)
  await page.getByRole('button', { name: 'Buscar' }).click()
  await page
    .locator('form')
    .filter({ hasText: 'Pack 4 clases' })
    .getByRole('button', { name: /Cobrar/ })
    .click()
  await expect(page.locator('p[role=status]')).toContainText('Cobro registrado')

  const mail = await waitForEmail(customer.email, /^Recibimos tu pago: Pack 4 clases/)
  expect(mail.text).toContain('Créditos: 4')
  expect(mail.text).toContain('Bs 280')
})
