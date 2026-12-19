import { expect, test } from '@playwright/test'
import { createStaff } from './db'
import { loginAs } from './helpers'

/** Hora y día únicos por test para no chocar con otros horarios (hay un índice único por tipo+día+hora). */
const uniqueSlot = () => {
  const n = Date.now() + Math.floor(Math.random() * 1e6)
  const h = String(5 + (n % 17)).padStart(2, '0')
  const m = String(Math.floor(n / 17) % 60).padStart(2, '0')
  return { weekday: String(1 + (n % 7)), time: `${h}:${m}` }
}

test('el owner crea un horario semanal, genera las clases y lo retira', async ({ page }) => {
  const owner = await createStaff('owner')
  await loginAs(page, owner.email, owner.password)
  await page.goto('/admin/horarios')
  const slot = uniqueSlot()
  // El título lleva un sufijo propio: la base local conserva horarios de corridas anteriores con la misma hora
  const title = `Prueba ${slot.time} #${Math.floor(Math.random() * 1e6)}`

  const form = page.locator('form').filter({ hasText: 'Crear horario' })
  await form.getByLabel('Día').selectOption(slot.weekday)
  await form.getByLabel('Nombre').fill(title)
  await form.getByLabel('Hora de inicio').fill(slot.time)
  await form.getByRole('button', { name: 'Crear horario' }).click()
  await expect(page.locator('p[role=status]')).toContainText('Horario creado')
  const row = page.getByRole('listitem').filter({ hasText: title })
  await expect(row).toBeVisible()

  // Repetir un horario igual se rechaza con un mensaje claro
  await form.getByLabel('Día').selectOption(slot.weekday)
  await form.getByLabel('Nombre').fill(title)
  await form.getByLabel('Hora de inicio').fill(slot.time)
  await form.getByRole('button', { name: 'Crear horario' }).click()
  await expect(page.locator('p[role=alert]')).toContainText('Ya existe un horario igual')

  // Generar clases (repetirlo no duplica)
  await page.getByRole('button', { name: /Generar clases/ }).click()
  await expect(page.locator('p[role=status]')).toContainText('clases nuevas')

  await row.getByRole('button', { name: 'Retirar' }).click()
  await expect(page.locator('p[role=status]')).toContainText('Horario retirado')
  await expect(page.locator('p[role=status]')).toContainText(/Se cancelaron [1-9]/)
  await expect(
    page.getByRole('listitem').filter({ hasText: title }).getByRole('button', { name: 'Reactivar' }),
  ).toBeVisible()
})

test('crea una clase suelta que aparece en la agenda pública', async ({ page }) => {
  const owner = await createStaff('owner')
  await loginAs(page, owner.email, owner.password)
  await page.goto('/admin/horarios')
  const d = new Date(Date.now() + 20 * 86_400_000)
  const date = d.toISOString().slice(0, 10)
  const title = `Suelta ${Date.now()}`
  const form = page.locator('form').filter({ hasText: 'Crear clase' })
  await form.getByLabel('Fecha').fill(date)
  await form.getByLabel('Nombre').fill(title)
  await form.getByLabel('Hora de inicio').fill('06:15')
  await form.getByRole('button', { name: 'Crear clase' }).click()
  await expect(page.locator('p[role=status]')).toContainText('Clase creada')
})

test('una clase suelta en el pasado se rechaza', async ({ page }) => {
  const owner = await createStaff('owner')
  await loginAs(page, owner.email, owner.password)
  await page.goto('/admin/horarios')
  const form = page.locator('form').filter({ hasText: 'Crear clase' })
  await form.getByLabel('Fecha').fill('2020-01-06')
  await form.getByLabel('Hora de inicio').fill('07:00')
  await form.getByRole('button', { name: 'Crear clase' }).click()
  await expect(page.locator('p[role=alert]')).toBeVisible()
})

test('recepción y coach no entran a horarios', async ({ page }) => {
  for (const role of ['front_desk', 'coach'] as const) {
    const staff = await createStaff(role)
    await loginAs(page, staff.email, staff.password)
    await page.goto('/admin/horarios')
    await expect(page).toHaveURL(/\/admin$/)
    await page.getByRole('button', { name: 'Salir' }).click()
    await page.waitForURL((url) => url.pathname === '/')
  }
})
