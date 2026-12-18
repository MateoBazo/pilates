import { describe, expect, it } from 'vitest'
import { renderOtpEmail } from './otp-email'

describe('renderOtpEmail', () => {
  const base = { studioName: 'PilatesBO', code: '042917', ttlMinutes: 10 }

  it('pone el código en el asunto, el texto y el HTML, con la vigencia', () => {
    const m = renderOtpEmail(base)
    expect(m.subject).toBe('042917 es tu código para restablecer tu contraseña de PilatesBO')
    for (const body of [m.text, m.html]) {
      expect(body).toContain('042917')
      expect(body).toContain('10 minutos')
      expect(body).toContain('PilatesBO')
    }
  })

  it('el correo de restablecer dice que la contraseña no cambia sin el código', () => {
    const m = renderOtpEmail({ ...base, purpose: 'reset' })
    expect(m.text).toContain('tu contraseña no cambia sin este código')
    expect(m.text).toMatch(/crear o restablecer la contraseña/)
    expect(m.html).toMatch(/crear o restablecer la contraseña/)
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

  describe('correo de registro (verificación del correo)', () => {
    const reg = { ...base, purpose: 'register' as const, fullName: 'Valeria Real' }

    it('explica que alguien crea una cuenta a ese nombre y que si no fue el destinatario no pasa nada', () => {
      const m = renderOtpEmail(reg)
      expect(m.subject).toBe('042917 es tu código para verificar tu correo en PilatesBO')
      for (const body of [m.text, m.html]) {
        expect(body).toContain('a nombre de')
        expect(body).toContain('Valeria Real')
        expect(body).toContain('no se creará ninguna cuenta')
      }
    })

    it('no habla de restablecer una contraseña (todavía no existe cuenta)', () => {
      expect(renderOtpEmail(reg).text).not.toMatch(/restablecer/i)
    })

    it('escapa el nombre de la persona en el HTML y no deja inyectar cabeceras', () => {
      const m = renderOtpEmail({ ...reg, fullName: '<script>x</script>\r\nBcc: a@b.c' })
      expect(m.html).not.toContain('<script>')
      expect(m.html).toContain('&lt;script&gt;')
      expect(m.subject).not.toMatch(/[\r\n]/)
      expect(m.text).not.toMatch(/\r/)
    })

    it('sin nombre, igual funciona', () => {
      const m = renderOtpEmail({ ...base, purpose: 'register' })
      expect(m.text).toContain('Alguien está creando una cuenta en PilatesBO con este correo')
    })
  })
})
