import { expect, test } from '@playwright/test'
import { createClass, createCustomer } from './db'
import { loginAs } from './helpers'

test('al reservar aparece el botón de WhatsApp con el mensaje de confirmación ya escrito', async ({
  page,
}) => {
  const customer = await createCustomer({ credits: 2, name: 'Valeria Quispe' })
  await loginAs(page, customer.email, customer.password)
  await page.goto(`/clases/${await createClass()}`)
  await page
    .getByRole('button', { name: /Reservar Camilla/ })
    .first()
    .click()
  await expect(page).toHaveURL(/\/mis-reservas\?ok=reserved&b=/)

  await expect(page.getByRole('heading', { name: 'Tu reserva ya está confirmada' })).toBeVisible()
  const link = page.getByRole('link', { name: 'Avisar al estudio por WhatsApp' })
  await expect(link).toBeVisible()
  const href = (await link.getAttribute('href')) ?? ''
  const url = new URL(href)
  expect(url.origin + url.pathname).toBe('https://wa.me/59170000000') // número del estudio, solo dígitos
  const text = url.searchParams.get('text') ?? ''
  expect(text).toContain('soy Valeria Quispe')
  expect(text).toContain('Confirmo mi reserva: Reformer E2E')
  expect(text).toMatch(/Camilla \d+/)
  expect(await link.getAttribute('target')).toBe('_blank')
  expect(await link.getAttribute('rel')).toContain('noopener')

  // La reserva vale aunque nunca se mande el WhatsApp
  await expect(page.getByText('Reformer E2E').first()).toBeVisible()
})

test('en «Próximas» cada reserva tiene su botón; sin reservas no hay ninguno', async ({ page }) => {
  const customer = await createCustomer({ credits: 2 })
  await loginAs(page, customer.email, customer.password)
  await page.goto('/mis-reservas')
  // (el pie de página tiene su propio enlace de contacto: se mira solo el contenido principal)
  await expect(page.getByRole('main').getByRole('link', { name: /WhatsApp/ })).toHaveCount(0)

  await page.goto(`/clases/${await createClass()}`)
  await page
    .getByRole('button', { name: /Reservar Camilla/ })
    .first()
    .click()
  await expect(page).toHaveURL(/\/mis-reservas\?ok=reserved/)
  await page.goto('/mis-reservas') // sin ?b=: ya no hay tarjeta, pero sí el botón de la reserva
  await expect(page.getByRole('heading', { name: 'Tu reserva ya está confirmada' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Avisar por WhatsApp' })).toHaveCount(1)
})

test('un id de reserva ajeno o inventado en la URL no muestra la tarjeta', async ({ page }) => {
  const customer = await createCustomer({ credits: 2 })
  await loginAs(page, customer.email, customer.password)
  await page.goto('/mis-reservas?ok=reserved&b=00000000-0000-4000-8000-000000000000')
  await expect(page.getByRole('heading', { name: 'Tu reserva ya está confirmada' })).toHaveCount(0)
})
