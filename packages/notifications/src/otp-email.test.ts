import { describe, expect, it } from 'vitest'
import { renderOtpEmail } from './otp-email'

describe('renderOtpEmail', () => {
  const base = { studioName: 'PilatesBO', code: '042917', ttlMinutes: 10 }

  it('pone el código en el asunto, el texto y el HTML, con la vigencia', () => {
    const m = renderOtpEmail(base)
    expect(m.subject).toBe('042917 es tu código de acceso a PilatesBO')
    for (const body of [m.text, m.html]) {
      expect(body).toContain('042917')
      expect(body).toContain('10 minutos')
      expect(body).toContain('PilatesBO')
    }
  })

  it('advierte que no se comparta y no incluye enlaces (nada que suplantar)', () => {
    const m = renderOtpEmail(base)
    expect(m.text).toMatch(/Nunca compartas/)
    expect(m.text + m.html).not.toMatch(/https?:\/\//)
  })

  it('escapa el nombre del estudio en el HTML (sin inyección)', () => {
    const m = renderOtpEmail({ ...base, studioName: `<img src=x onerror=alert(1)> & "Co"` })
    expect(m.html).not.toContain('<img')
    expect(m.html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Co&quot;')
  })

  it('un nombre con saltos de línea no puede inyectar cabeceras en el asunto', () => {
    const m = renderOtpEmail({ ...base, studioName: 'Estudio\r\nBcc: victima@x.com' })
    expect(m.subject).not.toMatch(/[\r\n]/)
    expect(m.subject).toContain('Estudio Bcc: victima@x.com')
  })
})
