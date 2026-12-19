import { expect, test } from '@playwright/test'
import { createClass, createCustomer, createFullClass, createStaff } from './db'
import { loginAs } from './helpers'

test.describe.configure({ mode: 'serial' })

test('la página principal informa del estudio: hero, clases, equipo, paquetes, preguntas y contacto', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('PilatesBO')
  for (const h of [
    'Reserva tu lugar en la semana',
    'Elige cómo quieres entrenar',
    'Tu lugar, elegido por ti',
    'Quiénes te dan clase',
    'Elige el plan que te sirva',
    'Antes de venir',
    'Ven a conocernos',
  ]) {
    await expect(page.getByRole('heading', { level: 2, name: h })).toBeVisible()
  }
  // Los paquetes salen de la configuración del estudio, con su precio por clase
  await expect(page.getByText('Bs 280')).toBeVisible()
  await expect(page.getByText('Bs 70 por clase')).toBeVisible()
  // La etiqueta de mejor precio por clase va en el paquete que de verdad sale más barato por clase
  const best = page.locator('li').filter({ hasText: 'Mejor precio por clase' })
  await expect(best).toHaveCount(1)
  await expect(best).toContainText('Pack 12 clases')
  // Las preguntas se despliegan
  await page.getByText('¿Necesito experiencia previa?').click()
  await expect(page.getByText('la profe adapta los ejercicios')).toBeVisible()
  // Una sola página (sin desborde horizontal) y con el mensaje de «datos de ejemplo»
  await expect(page.getByText('Los datos son de ejemplo')).toBeVisible()
})

test('sin sesión: los horarios se ven, avisan que hace falta cuenta y cada clase lleva a ingresar', async ({
  page,
}) => {
  const id = await createClass()
  await page.goto('/')
  await expect(page.getByText('Para reservar necesitas una cuenta')).toBeVisible()
  const card = page.locator('a[href^="/ingresar?next="]').filter({ hasText: 'Reformer' }).first()
  await expect(card).toBeVisible()
  // La clase de este test no es un enlace a la clase (eso exige sesión)
  await expect(page.locator(`a[href="/clases/${id}"]`)).toHaveCount(0)
  await card.click()
  await expect(page).toHaveURL(/\/ingresar\?next=%2Fclases%2F/)
})

test('con sesión de cliente: sin aviso de cuenta, y la clase lleva a elegir camilla', async ({ page }) => {
  const customer = await createCustomer({ credits: 2, name: 'Cliente Landing' })
  const id = await createClass()
  await loginAs(page, customer.email, customer.password)
  await page.goto('/')
  await expect(page.getByText('Para reservar necesitas una cuenta')).toHaveCount(0)
  const link = page.locator(`a[href="/clases/${id}"]`)
  await expect(link).toBeVisible()
  await expect(link).toContainText('Reservar')
  await link.click()
  await expect(page).toHaveURL(new RegExp(`/clases/${id}$`))
  await expect(page.getByRole('button', { name: /Reservar Camilla/ }).first()).toBeVisible()
})

test('una clase llena se muestra «Completa» y no se puede abrir', async ({ page }) => {
  const id = await createFullClass()
  await page.goto('/')
  await expect(
    page.locator(`a[href="/clases/${id}"], a[href="/ingresar"]`).filter({ hasText: 'Completa' }),
  ).toHaveCount(0)
  const full = page.getByText('Completa', { exact: true }).first()
  await expect(full).toBeVisible()
  await expect(full.locator('xpath=ancestor::a')).toHaveCount(0)
})

test('el personal ve «Ver» en vez de «Reservar» y entra al detalle de la clase', async ({ page }) => {
  const desk = await createStaff('front_desk')
  const id = await createClass()
  await loginAs(page, desk.email, desk.password)
  await page.goto('/')
  const link = page.locator(`a[href="/clases/${id}"]`)
  await expect(link).toContainText('Ver')
  await expect(link).not.toContainText('Reservar')
})

test.describe('celular', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('el menú se abre, lleva a la sección y se cierra; la página no se desborda', async ({ page }) => {
    await page.goto('/')
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    ).toBe(0)
    await page.getByRole('button', { name: 'Abrir menú' }).click()
    await expect(page.getByRole('link', { name: 'Paquetes', exact: true })).toBeVisible()
    await page.getByRole('link', { name: 'Paquetes', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Cerrar menú' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Elige el plan que te sirva' })).toBeInViewport()
    // Escape también lo cierra
    await page.getByRole('button', { name: 'Abrir menú' }).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Abrir menú' })).toBeFocused()
  })
})
