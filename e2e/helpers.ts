import { expect, type Page } from '@playwright/test'

const MAILPIT = 'http://localhost:8025'

/** Lee el código de 8 dígitos del último correo enviado a `email` (el asunto lo lleva al principio). */
export async function latestCode(email: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
    const body = (await res.json()) as { messages: Array<{ Subject: string; Created: string }> }
    const newest = body.messages.sort((a, b) => b.Created.localeCompare(a.Created))[0]
    const m = newest?.Subject.match(/^(\d{8})\b/)
    if (m?.[1]) return m[1]
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`No llegó ningún correo con código para ${email}`)
}

export async function clearMailbox(): Promise<void> {
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' })
}

/** Ingresa como una cuenta existente: pide el código, lo lee del buzón y lo escribe. */
export async function loginAs(page: Page, email: string): Promise<void> {
  await clearMailbox()
  await page.goto('/ingresar')
  await page.getByLabel('Correo electrónico').fill(email)
  await page.getByRole('button', { name: 'Enviarme el código' }).click()
  await expect(page).toHaveURL(/\/ingresar\/codigo/)
  await page.getByLabel('Código').fill(await latestCode(email))
  await page.getByRole('button', { name: 'Ingresar' }).click()
  // Esperar a que termine el ingreso (la cookie se fija antes de redirigir)
  await page.waitForURL((url) => !url.pathname.startsWith('/ingresar'))
}

export const uniqueEmail = (tag: string) =>
  `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@e2e.local`
