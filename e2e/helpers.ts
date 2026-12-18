import type { Page } from '@playwright/test'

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

/** Ingresa como una cuenta existente, con correo y contraseña. */
export async function loginAs(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/ingresar')
  await page.getByLabel('Correo electrónico').fill(email)
  await page.getByLabel('Contraseña').fill(password)
  await page.getByRole('button', { name: 'Ingresar' }).click()
  // Esperar a que termine el ingreso (la cookie se fija antes de redirigir)
  await page.waitForURL((url) => !url.pathname.startsWith('/ingresar'))
}

/** Cierra sesión y espera a que el servidor termine (redirige al inicio) antes de seguir. */
export async function logoutNow(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Salir' }).click()
  await page.waitForURL((url) => url.pathname === '/')
}

/** Llena el formulario de registro (sin enviarlo). */
export async function fillRegistration(
  page: Page,
  v: { email: string; name?: string; password: string; password2?: string },
): Promise<void> {
  await page.goto('/registro')
  await page.getByLabel('Nombre completo').fill(v.name ?? 'Valeria Prueba')
  await page.getByLabel('Correo electrónico').fill(v.email)
  await page.getByLabel('Celular').fill('71234567')
  await page.getByLabel('Contraseña', { exact: true }).fill(v.password)
  await page.getByLabel('Repite la contraseña').fill(v.password2 ?? v.password)
  await page.getByRole('checkbox').check()
}

export const uniqueEmail = (tag: string) =>
  `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@e2e.local`

export interface MailpitMessage {
  Subject: string
  Created: string
  ID: string
}

/** Espera (hasta `timeoutMs`) un correo para `email` cuyo asunto cumpla `subject`; devuelve el cuerpo en texto. */
export async function waitForEmail(
  email: string,
  subject: RegExp,
  timeoutMs = 45_000,
): Promise<{ subject: string; text: string }> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
    const body = (await res.json()) as { messages: MailpitMessage[] }
    const found = body.messages.find((m) => subject.test(m.Subject))
    if (found) {
      const msg = (await (await fetch(`${MAILPIT}/api/v1/message/${found.ID}`)).json()) as { Text: string }
      return { subject: found.Subject, text: msg.Text }
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error(`No llegó un correo «${subject}» para ${email}`)
}

/** Cuántos correos con ese asunto hay para `email` (para comprobar que NO se duplicó). */
export async function countEmails(email: string, subject: RegExp): Promise<number> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
  const body = (await res.json()) as { messages: MailpitMessage[] }
  return body.messages.filter((m) => subject.test(m.Subject)).length
}
