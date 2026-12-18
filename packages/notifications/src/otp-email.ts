export interface OtpEmailInput {
  studioName: string
  code: string
  ttlMinutes: number
  purpose?: 'register' | 'reset'
  /** Solo para `register`: nombre con el que se está creando la cuenta. */
  fullName?: string | undefined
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

/** Texto del correo con el código (verificar el correo o restablecer la contraseña). Sin enlaces: no hay nada en qué hacer clic ni suplantar. */
export function renderOtpEmail({
  studioName,
  code,
  ttlMinutes,
  purpose = 'reset',
  fullName,
}: OtpEmailInput): RenderedEmail {
  const name = oneLine(studioName)
  const registering = purpose === 'register'
  const who = fullName ? oneLine(fullName) : ''
  const subject = registering
    ? `${code} es tu código para verificar tu correo en ${name}`
    : `${code} es tu código para restablecer tu contraseña de ${name}`
  const intro = registering
    ? `Alguien está creando una cuenta en ${name}${who ? ` a nombre de ${who}` : ''} con este correo. Para confirmar que es tuyo, ingresa este código:`
    : `Recibimos una solicitud para crear o restablecer la contraseña de tu cuenta en ${name}. Tu código es:`
  const text = [
    intro,
    '',
    code,
    '',
    `Vence en ${ttlMinutes} minutos y sirve una sola vez.`,
    registering
      ? 'Si no fuiste tú, ignora este mensaje: no se creará ninguna cuenta.'
      : 'Si no lo pediste tú, ignora este mensaje: tu contraseña no cambia sin este código.',
    'Nunca compartas este código con nadie, ni siquiera con el estudio.',
  ].join('\n')
  const html = `<!doctype html>
<html lang="es"><body style="font-family:system-ui,sans-serif;color:#1a1a1a;max-width:480px;margin:0 auto;padding:24px">
<p>${registering ? `Alguien está creando una cuenta en <strong>${escapeHtml(name)}</strong>${who ? ` a nombre de <strong>${escapeHtml(who)}</strong>` : ''} con este correo. Para confirmar que es tuyo, ingresa este código:` : `Recibimos una solicitud para crear o restablecer la contraseña de tu cuenta en <strong>${escapeHtml(name)}</strong>. Tu código es:`}</p>
<p style="font-size:32px;letter-spacing:6px;font-weight:700;margin:16px 0">${escapeHtml(code)}</p>
<p>Vence en ${ttlMinutes} minutos y sirve una sola vez.</p>
<p style="color:#666;font-size:14px">${registering ? 'Si no fuiste tú, ignora este mensaje: no se creará ninguna cuenta.' : 'Si no lo pediste tú, ignora este mensaje: tu contraseña no cambia sin este código.'} Nunca compartas este código con nadie, ni siquiera con el estudio.</p>
</body></html>`
  return { subject, text, html }
}
