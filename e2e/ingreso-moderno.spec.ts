import { expect, test } from '@playwright/test'
import { createClass, createCustomer, createStaff, E2E_PASSWORD } from './db'
import { fillRegistration, latestCode, loginAs, uniqueEmail } from './helpers'

const BANNER = 'Ingresa para continuar con tu reserva'

test.describe('ingreso con destino (volver a la clase que quería reservar)', () => {
  test('desde la reserva: eligiendo camilla sin sesión, al ingresar vuelve al último paso con esa camilla', async ({
    page,
  }) => {
    const customer = await createCustomer({ credits: 2, name: 'Cliente Destino' })
    const id = await createClass()
    await page.goto(`/?clase=${id}#reservar`)
    await page
      .getByRole('link', { name: /^Elegir Camilla/ })
      .first()
      .click()
    await expect(page.getByRole('region', { name: 'Paso 3: confirmar' })).toBeVisible()
    const chosen = new URL(page.url()).searchParams.get('camilla')
    await page.getByRole('main').getByRole('link', { name: 'Ingresar' }).click()
    await expect(page.getByText(BANNER)).toBeVisible()
    await page.getByLabel('Correo electrónico').fill(customer.email)
    await page.getByLabel('Contraseña').fill(customer.password)
    await page.getByRole('button', { name: 'Ingresar' }).click()
    // Vuelve al paso 3 de la portada, con la misma camilla
    await expect(page.getByRole('region', { name: 'Paso 3: confirmar' })).toBeVisible()
    expect(new URL(page.url()).searchParams.get('camilla')).toBe(chosen)
    await page.getByRole('button', { name: 'Confirmar reserva' }).click()
    await expect(page.getByRole('heading', { name: 'Tu reserva ya está confirmada' })).toBeVisible()
  })

  test('un error de contraseña conserva el destino', async ({ page }) => {
    const id = await createClass()
    await page.goto(`/ingresar?next=${encodeURIComponent(`/clases/${id}`)}`)
    // Correo distinto en cada corrida: el bloqueo por intentos fallidos es por correo y se acumula entre corridas
    await page.getByLabel('Correo electrónico').fill(uniqueEmail('nadie'))
    await page.getByLabel('Contraseña').fill('una clave cualquiera 123')
    await page.getByRole('button', { name: 'Ingresar' }).click()
    await expect(page.locator('p[role=alert]')).toContainText('Correo o contraseña incorrectos')
    await expect(page).toHaveURL(/next=%2Fclases%2F/)
    await expect(page.getByText(BANNER)).toBeVisible()
  })

  for (const bad of [
    '/admin',
    '//evil.example/clases/x',
    'https://evil.example',
    '/mis-reservas',
    '/clases/no-es-un-id',
  ]) {
    test(`un destino no permitido (${bad}) se ignora: sin aviso y entra a «Mis reservas»`, async ({
      page,
    }) => {
      const customer = await createCustomer({ credits: 1, name: 'Cliente Ajeno' })
      await page.goto(`/ingresar?next=${encodeURIComponent(bad)}`)
      await expect(page.getByText(BANNER)).toHaveCount(0)
      await page.getByLabel('Correo electrónico').fill(customer.email)
      await page.getByLabel('Contraseña').fill(customer.password)
      await page.getByRole('button', { name: 'Ingresar' }).click()
      await expect(page).toHaveURL(/\/mis-reservas/)
    })
  }

  test('el personal siempre va a su panel, aunque venga con un destino de clase', async ({ page }) => {
    const desk = await createStaff('front_desk')
    const id = await createClass()
    await page.goto(`/ingresar?next=${encodeURIComponent(`/clases/${id}`)}`)
    await page.getByLabel('Correo electrónico').fill(desk.email)
    await page.getByLabel('Contraseña').fill(desk.password)
    await page.getByRole('button', { name: 'Ingresar' }).click()
    await expect(page).toHaveURL(/\/admin/)
  })

  test('creando la cuenta desde una clase: tras confirmar el correo vuelve a esa clase', async ({ page }) => {
    const id = await createClass()
    const email = uniqueEmail('destino')
    await fillRegistration(page, { email, password: E2E_PASSWORD, next: `/clases/${id}` })
    await expect(page.getByText('Crea tu cuenta para reservar esta clase')).toBeVisible()
    await page.getByRole('button', { name: 'Continuar' }).click()
    await expect(page).toHaveURL(/\/verificar\?.*next=%2Fclases%2F/)
    await page.getByLabel('Código').fill(await latestCode(email))
    await page.getByRole('button', { name: 'Crear mi cuenta' }).click()
    await expect(page).toHaveURL(new RegExp(`/\\?clase=${id}`))
    await expect(page.getByRole('region', { name: 'Paso 2: camilla' })).toBeVisible()
  })

  test('un invitado que llega a confirmar es enviado a ingresar con ese destino', async ({ page }) => {
    const id = await createClass()
    await page.goto(`/clases/${id}`) // dirección antigua: lleva al asistente
    await page
      .getByRole('link', { name: /^Elegir Camilla/ })
      .first()
      .click()
    await page.getByRole('main').getByRole('link', { name: 'Ingresar' }).click()
    await expect(page).toHaveURL(/\/ingresar\?next=%2Fclases%2F/)
    await expect(page.getByText(BANNER)).toBeVisible()
  })
})

test.describe('formulario', () => {
  test('«Mostrar» revela la contraseña y «Ocultar» la vuelve a tapar', async ({ page }) => {
    await page.goto('/ingresar')
    const field = page.locator('#password')
    await expect(field).toHaveAttribute('type', 'password')
    await page.getByRole('button', { name: 'Mostrar' }).click()
    await expect(field).toHaveAttribute('type', 'text')
    await expect(page.getByRole('button', { name: 'Ocultar' })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: 'Ocultar' }).click()
    await expect(field).toHaveAttribute('type', 'password')
  })

  test('los campos traen el autocompletado y el teclado correctos', async ({ page }) => {
    await page.goto('/ingresar')
    await expect(page.getByLabel('Correo electrónico')).toHaveAttribute('autocomplete', 'username')
    await expect(page.getByLabel('Correo electrónico')).toHaveAttribute('inputmode', 'email')
    await expect(page.locator('#password')).toHaveAttribute('autocomplete', 'current-password')
    await page.goto('/registro')
    await expect(page.locator('#password')).toHaveAttribute('autocomplete', 'new-password')
    await expect(page.locator('#password2')).toHaveAttribute('autocomplete', 'new-password')
  })

  test('mientras envía, el botón avisa «Ingresando…» y no admite un segundo clic', async ({ page }) => {
    const customer = await createCustomer({ credits: 1, name: 'Cliente Lento' })
    let posts = 0
    await page.route('**/ingresar', async (route) => {
      if (route.request().method() === 'POST') {
        posts++
        await new Promise((r) => setTimeout(r, 900)) // servidor lento
      }
      await route.continue()
    })
    await page.goto('/ingresar')
    await page.getByLabel('Correo electrónico').fill(customer.email)
    await page.getByLabel('Contraseña').fill(customer.password)
    const button = page.getByRole('button', { name: 'Ingresar' })
    await button.click()
    await expect(page.getByRole('button', { name: 'Ingresando…' })).toHaveAttribute('aria-disabled', 'true')
    await page.getByRole('button', { name: 'Ingresando…' }).click({ force: true }) // segundo clic: no debe enviar otra vez
    await expect(page).toHaveURL(/\/mis-reservas/)
    expect(posts).toBe(1)
  })

  test('la contraseña no viaja nunca en la URL, ni siquiera tras un error', async ({ page }) => {
    await page.goto('/ingresar')
    await page.getByLabel('Correo electrónico').fill(uniqueEmail('alguien'))
    await page.getByLabel('Contraseña').fill('mi clave secreta 2026')
    await page.getByRole('button', { name: 'Ingresar' }).click()
    await expect(page.locator('p[role=alert]')).toBeVisible()
    expect(page.url()).not.toContain('secreta')
    expect(page.url()).not.toContain('password')
  })
})

test.describe('diseño', () => {
  test('en escritorio hay panel con la marca; en celular solo el formulario, sin desborde', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/ingresar')
    await expect(page.locator('aside')).toBeVisible()
    await expect(page.locator('aside')).toContainText('PilatesBO')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/ingresar')
    await expect(page.locator('aside')).toBeHidden()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    ).toBe(0)
  })

  test('las demás pantallas de acceso comparten el marco (registro, código, recuperar)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    for (const [path, title] of [
      ['/registro', 'Crear mi cuenta'],
      ['/verificar?email=ana@e2e.local', 'Confirma tu correo'],
      ['/recuperar', 'Crear o recuperar mi contraseña'],
      ['/recuperar/codigo?email=ana@e2e.local', 'Nueva contraseña'],
    ] as const) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(new RegExp(title, 'i'))
      await expect(page.locator('aside')).toBeVisible()
    }
  })
})

test('un cliente ya existente puede seguir entrando por la vía de siempre', async ({ page }) => {
  const customer = await createCustomer({ credits: 1, name: 'Cliente Clásico' })
  await loginAs(page, customer.email, customer.password)
  await expect(page).toHaveURL(/\/mis-reservas/)
})
