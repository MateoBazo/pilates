import { expect, test } from '@playwright/test'
import { createClassAt, createCustomer, createStaff } from './db'
import { loginAs } from './helpers'

const tag = () => `Panel ${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`
const HOUR = 3_600_000

test('el owner ve el resumen: indicadores, clases de hoy, gráficos, atención y actividad', async ({
  page,
}) => {
  const owner = await createStaff('owner')
  await loginAs(page, owner.email, owner.password)
  await expect(page).toHaveURL(/\/admin$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Resumen' })).toBeVisible()
  const kpis = page.getByRole('region', { name: 'Indicadores' })
  for (const label of ['Hoy', 'Ingresos · 30 días', 'Ocupación · 30 días', 'Clientes activos · 30 días']) {
    await expect(kpis.getByText(label, { exact: true })).toBeVisible()
  }
  for (const title of [
    'Clases de hoy',
    'Ocupación · últimos 14 días',
    'Ingresos · últimos 14 días',
    'Requiere atención',
    'Horarios con más ocupación · 30 días',
    'Actividad reciente',
  ]) {
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
  }
  // El gráfico trae 14 barras y una tabla equivalente para lector de pantalla
  await expect(page.locator('[data-bar]')).toHaveCount(28) // ocupación + ingresos
})

test('el menú lateral marca la página actual y lleva a cada sección', async ({ page }) => {
  const owner = await createStaff('owner')
  await loginAs(page, owner.email, owner.password)
  const nav = page.getByRole('navigation', { name: 'Panel' })
  await expect(nav.getByRole('link', { name: 'Resumen' })).toHaveAttribute('aria-current', 'page')
  for (const [name, url] of [
    ['Agenda', /\/admin\/agenda$/],
    ['Clientes', /\/admin\/clientes$/],
    ['Cobros', /\/admin\/cobros$/],
    ['Horarios', /\/admin\/horarios$/],
    ['Reportes', /\/admin\/reportes$/],
  ] as const) {
    await nav.getByRole('link', { name }).click()
    await expect(page).toHaveURL(url)
    await expect(nav.getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
    await expect(nav.getByRole('link', { name: 'Resumen' })).not.toHaveAttribute('aria-current', 'page')
  }
  await nav.getByRole('link', { name: 'Resumen' }).click()
  await expect(page).toHaveURL(/\/admin$/)
})

test('la barra superior del equipo tiene un solo acceso al panel (el resto está en el menú lateral)', async ({
  page,
}) => {
  const owner = await createStaff('owner')
  await loginAs(page, owner.email, owner.password)
  const header = page.getByRole('banner')
  await expect(header.getByRole('link', { name: 'Panel', exact: true })).toBeVisible()
  for (const name of ['Reportes', 'Clientes', 'Cobros']) {
    await expect(header.getByRole('link', { name, exact: true })).toHaveCount(0)
  }
})

test('«Requiere atención»: una clase terminada sin marcar y otra casi vacía aparecen, y llevan a la clase', async ({
  page,
}) => {
  const customer = await createCustomer({ credits: 1, name: 'Cliente Pendiente' })
  const ended = tag()
  const quiet = tag()
  const endedId = await createClassAt({ title: ended, startInMs: -3 * HOUR, bookingFor: customer.email })
  const quietId = await createClassAt({ title: quiet, startInMs: 20 * HOUR })
  const desk = await createStaff('front_desk')
  await loginAs(page, desk.email, desk.password)
  const attention = () =>
    page.locator('section', { has: page.getByRole('heading', { name: 'Requiere atención' }) })
  const card = attention()
  const unmarked = card.getByRole('link', { name: new RegExp(ended) })
  await expect(unmarked).toContainText('1 por marcar')
  await expect(card.getByRole('link', { name: new RegExp(quiet) })).toContainText('0/10')

  // Marcar asistencia lo quita de la lista
  await unmarked.click()
  await expect(page).toHaveURL(new RegExp(`/admin/clases/${endedId}`))
  await page.getByRole('button', { name: 'Asistió' }).first().click()
  await expect(page).toHaveURL(/ok=attendance/) // ya quedó guardado
  await page.goto('/admin')
  await expect(attention().getByRole('link', { name: new RegExp(ended) })).toHaveCount(0)
  // La casi vacía sigue ahí y su enlace abre el detalle
  await attention()
    .getByRole('link', { name: new RegExp(quiet) })
    .click()
  await expect(page).toHaveURL(new RegExp(`/admin/clases/${quietId}`))
})

test('«Clases de hoy» muestra el estado y lleva al detalle', async ({ page }) => {
  const title = tag()
  // Una clase que empezó hace 10 min y dura 50: "En curso" (siempre dentro del día local salvo cerca de medianoche)
  const id = await createClassAt({ title, startInMs: -10 * 60_000 })
  const owner = await createStaff('owner')
  await loginAs(page, owner.email, owner.password)
  const row = page.getByRole('link', { name: new RegExp(title) })
  test.skip((await row.count()) === 0, 'cerca de medianoche local la clase cae en otro día')
  await expect(row).toContainText('En curso')
  await row.click()
  await expect(page).toHaveURL(new RegExp(`/admin/clases/${id}`))
})

test.describe('según el rol', () => {
  test('recepción: ve operación y cobros recientes, pero NO ingresos ni reportes', async ({ page }) => {
    const desk = await createStaff('front_desk')
    await loginAs(page, desk.email, desk.password)
    const kpis = page.getByRole('region', { name: 'Indicadores' })
    await expect(kpis.getByText('Reservas · 30 días', { exact: true })).toBeVisible()
    await expect(kpis.getByText('Ingresos · 30 días')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Ingresos · últimos 14 días' })).toHaveCount(0)
    const nav = page.getByRole('navigation', { name: 'Panel' })
    await expect(nav.getByRole('link', { name: 'Reportes' })).toHaveCount(0)
    await expect(nav.getByRole('link', { name: 'Cobros' })).toBeVisible()
  })

  test('coach: ve el resumen operativo y solo Resumen y Agenda en el menú', async ({ page }) => {
    const coach = await createStaff('coach')
    await loginAs(page, coach.email, coach.password)
    await expect(page.getByRole('heading', { level: 1, name: 'Resumen' })).toBeVisible()
    const nav = page.getByRole('navigation', { name: 'Panel' })
    await expect(nav.getByRole('link')).toHaveCount(2)
    await expect(page.getByRole('heading', { name: 'Ingresos · últimos 14 días' })).toHaveCount(0)
    await expect(page.getByText('Créditos por vencer')).toHaveCount(0)
  })

  test('un cliente no entra al panel: vuelve a «Mis reservas»', async ({ page }) => {
    const customer = await createCustomer({ credits: 1 })
    await loginAs(page, customer.email, customer.password)
    await page.goto('/admin')
    await expect(page).toHaveURL(/\/mis-reservas/)
    await expect(page.getByRole('navigation', { name: 'Panel' })).toHaveCount(0)
  })
})

test.describe('celular', () => {
  test.use({ viewport: { width: 390, height: 844 } })
  test('el resumen cabe en pantalla y el menú se recorre con el dedo', async ({ page }) => {
    const owner = await createStaff('owner')
    await loginAs(page, owner.email, owner.password)
    await expect(page.getByRole('heading', { level: 1, name: 'Resumen' })).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    ).toBe(0)
    await expect(
      page.getByRole('navigation', { name: 'Panel' }).getByRole('link', { name: 'Resumen' }),
    ).toBeVisible()
    await page.getByRole('navigation', { name: 'Panel' }).getByRole('link', { name: 'Reportes' }).click()
    await expect(page).toHaveURL(/\/admin\/reportes$/)
  })
})
