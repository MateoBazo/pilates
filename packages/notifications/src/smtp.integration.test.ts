import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createNotifier } from './factory'
import { consoleNotifier } from './index'
import { type SmtpConfig, SmtpConfigError, smtpConfigFromEnv, smtpNotifier } from './smtp'
import { startTestSmtp, type TestSmtp } from './testing'

const branding = { studioName: 'PilatesBO', otpTtlMinutes: 10 }
let server: TestSmtp
let plain: TestSmtp

beforeAll(async () => {
  server = await startTestSmtp({ user: 'reservas@pilatesbo.bo', pass: 'clave-segura' })
  plain = await startTestSmtp({ user: 'dev', pass: 'dev', startTls: false })
})
afterAll(async () => {
  await server?.stop()
  await plain?.stop()
})

const cfg = (over: Partial<SmtpConfig> = {}): SmtpConfig => ({
  host: '127.0.0.1',
  port: server.port,
  security: 'starttls',
  user: 'reservas@pilatesbo.bo',
  pass: 'clave-segura',
  from: 'PilatesBO <reservas@pilatesbo.bo>',
  // El servidor de prueba usa un certificado autofirmado
  tls: { rejectUnauthorized: false },
  ...over,
})

describe('smtpNotifier contra un servidor SMTP real', () => {
  it('envía el correo con el código, remitente, destinatario y cuerpo correctos (STARTTLS + autenticación)', async () => {
    const before = server.messages.length
    await smtpNotifier(cfg(), branding).sendOtp('ana@ejemplo.com', '042917')

    expect(server.messages).toHaveLength(before + 1)
    const m = server.messages.at(-1)
    expect(m?.subject).toBe('042917 es tu código para restablecer tu contraseña de PilatesBO')
    expect(m?.from?.text).toContain('reservas@pilatesbo.bo')
    expect(m?.to).toMatchObject({ text: 'ana@ejemplo.com' })
    expect(m?.text).toContain('042917')
    expect(m?.text).toContain('10 minutos')
    expect(m?.html).toContain('042917')
    expect(server.authenticated).toContain('reservas@pilatesbo.bo')
  })

  it('credenciales incorrectas: falla y no se entrega nada', async () => {
    const before = server.messages.length
    await expect(
      smtpNotifier(cfg({ pass: 'incorrecta' }), branding).sendOtp('ana@ejemplo.com', '111111'),
    ).rejects.toThrow()
    expect(server.messages).toHaveLength(before)
  })

  it('servidor caído: falla con error claro (sin colgarse)', async () => {
    await expect(
      smtpNotifier(cfg({ port: 1 }), branding).sendOtp('ana@ejemplo.com', '111111'),
    ).rejects.toThrow(/ECONNREFUSED|connect/i)
  })

  it('exige STARTTLS: contra un servidor que no lo ofrece, NO envía credenciales ni el código', async () => {
    const before = plain.messages.length
    await expect(
      smtpNotifier(cfg({ port: plain.port, user: 'dev', pass: 'dev' }), branding).sendOtp(
        'ana@ejemplo.com',
        '222222',
      ),
    ).rejects.toThrow()
    expect(plain.messages).toHaveLength(before)
    expect(plain.authenticated).toEqual([])
  })

  it('el modo "none" funciona solo para desarrollo local (sin credenciales)', async () => {
    const open = await startOpenServer()
    try {
      await smtpNotifier(
        { host: '127.0.0.1', port: open.port, security: 'none', from: 'dev@local.test' },
        branding,
      ).sendOtp('ana@ejemplo.com', '333333')
      expect(open.messages.at(-1)?.text).toContain('333333')
    } finally {
      await open.stop()
    }
  })

  it.each([
    'ana@ejemplo.com\r\nBcc: victima@x.com',
    'ana@ejemplo.com\nBcc: victima@x.com',
    'ana@ejemplo.com, otra@x.com',
    'dos@a.com;tres@b.com',
    '<ana@ejemplo.com>',
    'sin-arroba',
    '',
  ])('rechaza destinatarios peligrosos o inválidos antes de enviar: %j', async (to) => {
    const before = server.messages.length
    await expect(smtpNotifier(cfg(), branding).sendOtp(to, '444444')).rejects.toThrow('Destinatario inválido')
    expect(server.messages).toHaveLength(before)
  })
})

describe('smtpConfigFromEnv', () => {
  const ok = {
    SMTP_HOST: 'mail.pilatesbo.bo',
    MAIL_FROM: 'PilatesBO <reservas@pilatesbo.bo>',
    SMTP_USER: 'u',
    SMTP_PASS: 'p',
  }

  it('usa STARTTLS en el 587 por defecto y TLS implícito en el 465', () => {
    expect(smtpConfigFromEnv(ok)).toMatchObject({ port: 587, security: 'starttls', user: 'u' })
    expect(smtpConfigFromEnv({ ...ok, SMTP_PORT: '465' })).toMatchObject({ port: 465, security: 'tls' })
  })

  it.each([
    ['sin host', { ...ok, SMTP_HOST: '' }, /SMTP_HOST/],
    ['sin remitente', { ...ok, MAIL_FROM: '' }, /MAIL_FROM/],
    ['puerto inválido', { ...ok, SMTP_PORT: 'abc' }, /SMTP_PORT/],
    ['puerto fuera de rango', { ...ok, SMTP_PORT: '70000' }, /SMTP_PORT/],
    ['seguridad desconocida', { ...ok, SMTP_SECURITY: 'ssl3' }, /SMTP_SECURITY/],
    ['usuario sin clave', { ...ok, SMTP_PASS: '' }, /juntos/],
    ['salto de línea en el remitente', { ...ok, MAIL_FROM: 'a@b.com\nBcc: x@y.com' }, /saltos de línea/],
    [
      'sin cifrado en producción',
      { ...ok, SMTP_SECURITY: 'none', SMTP_USER: '', SMTP_PASS: '', NODE_ENV: 'production' },
      /producción/,
    ],
    ['credenciales sin cifrado', { ...ok, SMTP_SECURITY: 'none' }, /sin cifrar/],
  ])('rechaza: %s', (_n, env, msg) => {
    expect(() => smtpConfigFromEnv(env)).toThrow(SmtpConfigError)
    expect(() => smtpConfigFromEnv(env)).toThrow(msg)
  })

  it('permite sin cifrado ni credenciales fuera de producción (Mailpit local)', () => {
    expect(
      smtpConfigFromEnv({
        SMTP_HOST: 'localhost',
        MAIL_FROM: 'dev@local.test',
        SMTP_PORT: '1025',
        SMTP_SECURITY: 'none',
      }),
    ).toMatchObject({
      security: 'none',
    })
  })
})

describe('createNotifier', () => {
  it('con SMTP_HOST usa SMTP', () => {
    const n = createNotifier({ SMTP_HOST: 'mail.x.bo', MAIL_FROM: 'a@x.bo' }, branding)
    expect(n).toHaveProperty('sendOtp')
    expect(n).not.toBe(consoleNotifier)
  })

  it('en desarrollo sin SMTP cae a la consola', async () => {
    const n = createNotifier({ NODE_ENV: 'development' }, branding)
    await expect(n.sendOtp('a@b.co', '123456')).resolves.toBeUndefined()
  })

  it('en producción sin SMTP se niega a arrancar, y la consola nunca funciona', async () => {
    expect(() => createNotifier({ NODE_ENV: 'production' }, branding)).toThrow(/correo/)
    const prev = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    try {
      await expect(consoleNotifier().sendOtp('a@b.co', '123456')).rejects.toThrow(/producción/)
    } finally {
      process.env.NODE_ENV = prev
    }
  })
})

/** Servidor SMTP sin autenticación ni cifrado, solo para el modo "none". */
async function startOpenServer() {
  const { SMTPServer } = await import('smtp-server')
  const { simpleParser } = await import('mailparser')
  const messages: Awaited<ReturnType<typeof simpleParser>>[] = []
  const s = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS', 'AUTH'],
    logger: false,
    onData(stream, _sess, cb) {
      simpleParser(stream).then((m) => {
        messages.push(m)
        cb()
      }, cb)
    },
  })
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  const port = (s.server.address() as import('node:net').AddressInfo).port
  return { port, messages, stop: () => new Promise<void>((r) => s.close(() => r())) }
}
