export interface OtpEmailInput {
  studioName: string
  code: string
  ttlMinutes: number
}

export interface RenderedEmail {
  subject: string
  text: string
  html: string
}

const escapeHtml = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

/** Quita saltos de línea: el nombre del estudio va en un asunto de email y no puede inyectar cabeceras. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim()

/** Texto del correo con el código de acceso. Sin enlaces: no hay nada en qué hacer clic ni suplantar. */
export function renderOtpEmail({ studioName, code, ttlMinutes }: OtpEmailInput): RenderedEmail {
  const name = oneLine(studioName)
  const subject = `${code} es tu código de acceso a ${name}`
  const text = [
    `Tu código de acceso a ${name} es:`,
    '',
    code,
    '',
    `Vence en ${ttlMinutes} minutos y sirve una sola vez.`,
    'Si no lo pediste tú, ignora este mensaje: nadie puede entrar a tu cuenta sin el código.',
    'Nunca compartas este código con nadie, ni siquiera con el estudio.',
  ].join('\n')
  const html = `<!doctype html>
<html lang="es"><body style="font-family:system-ui,sans-serif;color:#1a1a1a;max-width:480px;margin:0 auto;padding:24px">
<p>Tu código de acceso a <strong>${escapeHtml(name)}</strong> es:</p>
<p style="font-size:32px;letter-spacing:6px;font-weight:700;margin:16px 0">${escapeHtml(code)}</p>
<p>Vence en ${ttlMinutes} minutos y sirve una sola vez.</p>
<p style="color:#666;font-size:14px">Si no lo pediste tú, ignora este mensaje: nadie puede entrar a tu cuenta sin el código. Nunca compartas este código con nadie, ni siquiera con el estudio.</p>
</body></html>`
  return { subject, text, html }
}
