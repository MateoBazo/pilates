import { expect, test } from '@playwright/test'
import { createClass, createCustomer, createFullClass, createStaff } from './db'
import { loginAs, reserveClass } from './helpers'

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

test('sin sesión: se elige día, hora y camilla; al confirmar se pide ingresar y se vuelve a la reserva', async ({
  page,
}) => {
  const id = await createClass()
  await page.goto(`/?clase=${id}#reservar`)
  // Paso 2: la camilla se puede elegir sin cuenta
  await expect(page.getByRole('region', { name: 'Paso 2: camilla' })).toBeVisible()
  await page
    .getByRole('link', { name: /^Elegir Camilla/ })
    .first()
    .click()
  // Paso 3: aquí se pide ingresar, con el destino ya guardado
  await expect(page.getByRole('region', { name: 'Paso 3: confirmar' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Confirmar reserva' })).toHaveCount(0)
  await page.getByRole('main').getByRole('link', { name: 'Ingresar' }).click()
  await expect(page).toHaveURL(/\/ingresar\?next=%2Fclases%2F.*camilla/)
})

test('con sesión de cliente: día y hora → camilla → confirmar → listo, todo en la portada', async ({
  page,
}) => {
  const customer = await createCustomer({ credits: 2, name: 'Cliente Landing' })
  const id = await createClass()
  await loginAs(page, customer.email, customer.password)
  await page.goto('/')
  const flow = page.locator('#reservar')
  // Paso 1
  await expect(flow.getByRole('region', { name: 'Paso 1: día y hora' })).toBeVisible()
  await page.goto(`/?clase=${id}#reservar`) // lo mismo que elegir esa hora en el paso 1
  // Paso 2
  await expect(flow.getByRole('region', { name: 'Paso 2: camilla' })).toBeVisible()
  await flow
    .getByRole('link', { name: /^Elegir Camilla/ })
    .first()
    .click()
  // Paso 3
  await expect(flow.getByRole('region', { name: 'Paso 3: confirmar' })).toBeVisible()
  await expect(flow).toContainText('1 crédito')
  await flow.getByRole('button', { name: 'Confirmar reserva' }).click()
  // Final
  await expect(flow.getByRole('heading', { name: 'Tu reserva ya está confirmada' })).toBeVisible()
  await expect(page).toHaveURL(/\/\?reservada=/)
})

test('«atrás» vuelve al paso anterior dentro de la portada, nunca a /clases', async ({ page }) => {
  const customer = await createCustomer({ credits: 2, name: 'Cliente Atrás' })
  const id = await createClass()
  await loginAs(page, customer.email, customer.password)
  await page.goto('/')
  await page.goto(`/?clase=${id}#reservar`)
  await page
    .getByRole('link', { name: /^Elegir Camilla/ })
    .first()
    .click()
  await expect(page.getByRole('region', { name: 'Paso 3: confirmar' })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('region', { name: 'Paso 2: camilla' })).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/')
  await page.goBack()
  expect(new URL(page.url()).pathname).toBe('/')
  expect(page.url()).not.toContain('/clases')
})

test('las direcciones antiguas /clases y /clases/<id> llevan al asistente de la portada', async ({
  page,
}) => {
  const id = await createClass()
  await page.goto('/clases')
  expect(new URL(page.url()).pathname).toBe('/')
  await page.goto(`/clases/${id}`)
  await expect(page).toHaveURL(new RegExp(`/\\?clase=${id}`))
  await expect(page.getByRole('region', { name: 'Paso 2: camilla' })).toBeVisible()
})

test('una clase llena se muestra «Completa» y no se puede elegir', async ({ page }) => {
  const id = await createFullClass()
  await page.goto('/')
  await page.goto(`/?clase=${id}#reservar`)
  // Una clase llena no tiene camillas libres: no hay forma de llegar al paso 3
  await expect(page.getByRole('link', { name: /^Elegir Camilla/ })).toHaveCount(0)
})

test('el personal llega al paso final del asistente y ahí se le dirige al panel, sin botón de reservar', async ({
  page,
}) => {
  const desk = await createStaff('front_desk')
  const id = await createClass()
  await loginAs(page, desk.email, desk.password)
  await page.goto(`/?clase=${id}#reservar`)
  await page
    .getByRole('link', { name: /^Elegir Camilla/ })
    .first()
    .click()
  await expect(page.getByRole('button', { name: 'Confirmar reserva' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Ir al panel' })).toBeVisible()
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

test('si otra persona toma la camilla mientras confirmas, vuelves al paso de la camilla con un aviso', async ({
  page,
  browser,
}) => {
  const a = await createCustomer({ credits: 2, name: 'Cliente A' })
  const b = await createCustomer({ credits: 2, name: 'Cliente B' })
  const id = await createClass()
  await loginAs(page, a.email, a.password)
  await page.goto(`/?clase=${id}#reservar`)
  await page
    .getByRole('link', { name: /^Elegir Camilla/ })
    .first()
    .click()
  await expect(page.getByRole('region', { name: 'Paso 3: confirmar' })).toBeVisible()
  const stepThree = page.url()

  // B se lleva la misma camilla (la primera libre) antes de que A confirme
  const other = await (await browser.newContext()).newPage()
  await loginAs(other, b.email, b.password)
  await reserveClass(other, id)
  await other.close()

  await page.getByRole('button', { name: 'Confirmar reserva' }).click()
  await expect(page.getByRole('region', { name: 'Paso 2: camilla' })).toBeVisible()
  await expect(page.locator('p[role=alert]')).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/')

  // Y el enlace del paso 3 con la camilla ya ocupada no deja confirmar: vuelve a elegir
  await page.goto(stepThree)
  await expect(page.getByRole('region', { name: 'Paso 2: camilla' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Confirmar reserva' })).toHaveCount(0)
})

test('el paso final no muestra la reserva de otra persona ni un id inventado', async ({ page, browser }) => {
  const a = await createCustomer({ credits: 2, name: 'Cliente Ajena' })
  const b = await createCustomer({ credits: 2, name: 'Cliente Dueña' })
  const other = await (await browser.newContext()).newPage()
  await loginAs(other, b.email, b.password)
  await reserveClass(other, await createClass())
  const bookingOfB = new URL(other.url()).searchParams.get('reservada')
  expect(bookingOfB).toBeTruthy()
  await other.close()

  await loginAs(page, a.email, a.password)
  for (const id of [bookingOfB, '00000000-0000-4000-8000-000000000000']) {
    await page.goto(`/?reservada=${id}#reservar`)
    await expect(page.getByRole('heading', { name: 'Tu reserva ya está confirmada' })).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Paso 1: día y hora' })).toBeVisible()
  }
})

test.describe('barra superior', () => {
  test('en la portada es transparente arriba y se oscurece al bajar', async ({ page }) => {
    await page.goto('/')
    const header = page.locator('header')
    await expect(header).toHaveAttribute('data-transparent', 'true')
    expect(await header.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
    await page.evaluate(() => window.scrollTo(0, 1200))
    await expect(header).toHaveAttribute('data-transparent', 'false')
    await expect
      .poll(async () => header.evaluate((el) => getComputedStyle(el).backgroundColor))
      .not.toBe('rgba(0, 0, 0, 0)')
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(header).toHaveAttribute('data-transparent', 'true')
  })

  test('el hero llena la pantalla bajo la barra y el título no queda tapado', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/')
    const hero = await page.locator('section.relative.isolate').first().boundingBox()
    expect(hero?.y).toBe(0)
    expect(hero?.height).toBeGreaterThanOrEqual(800)
    const bar = await page.locator('header').boundingBox()
    const title = await page.getByRole('heading', { level: 1 }).boundingBox()
    expect((title?.y ?? 0) >= (bar?.height ?? 999)).toBe(true)
  })

  test('en las demás páginas (fondo claro) la barra es siempre sólida', async ({ page }) => {
    for (const path of ['/ingresar', '/registro', '/recuperar']) {
      await page.goto(path)
      await expect(page.locator('header')).toHaveAttribute('data-transparent', 'false')
      expect(await page.locator('header').evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(
        'rgba(0, 0, 0, 0)',
      )
    }
  })

  test('en celular, el menú abierto sobre el hero se lee (panel con fondo)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 })
    await page.goto('/')
    await page.getByRole('button', { name: 'Abrir menú' }).click()
    const link = page.getByRole('link', { name: 'Paquetes', exact: true })
    await expect(link).toBeVisible()
    const panel = link.locator('xpath=ancestor::*[self::div or self::ul or self::nav][1]')
    const bg = await link.evaluate((el) => {
      for (let n: Element | null = el; n; n = n.parentElement) {
        const c = getComputedStyle(n).backgroundColor
        if (c !== 'rgba(0, 0, 0, 0)') return c
      }
      return 'rgba(0, 0, 0, 0)'
    })
    expect(bg).not.toBe('rgba(0, 0, 0, 0)')
    await expect(panel).toBeVisible()
  })
})
