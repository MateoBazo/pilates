import type { AddressInfo } from 'node:net'
import { type ParsedMail, simpleParser } from 'mailparser'
import { SMTPServer } from 'smtp-server'

export interface TestSmtp {
  port: number
  /** Correos recibidos, ya interpretados. */
  readonly messages: ParsedMail[]
  /** Sesiones SMTP que llegaron a autenticarse. */
  readonly authenticated: string[]
  stop(): Promise<void>
}

/** Servidor SMTP real en memoria, solo para tests. Acepta un único usuario/clave. */
export async function startTestSmtp(opts: {
  user: string
  pass: string
  startTls?: boolean
}): Promise<TestSmtp> {
  const messages: ParsedMail[] = []
  const authenticated: string[] = []
  const server = new SMTPServer({
    authOptional: false,
    // Sin TLS implícito: STARTTLS se ofrece (certificado autofirmado incluido en la librería).
    secure: false,
    disabledCommands: opts.startTls === false ? ['STARTTLS'] : [],
    allowInsecureAuth: opts.startTls === false,
    logger: false,
    onAuth(auth, _session, cb) {
      if (auth.username === opts.user && auth.password === opts.pass) {
        authenticated.push(auth.username)
        cb(null, { user: auth.username })
      } else {
        cb(new Error('Credenciales inválidas'))
      }
    },
    onData(stream, _session, cb) {
      simpleParser(stream)
        .then((m) => {
          messages.push(m)
          cb()
        })
        .catch(cb)
    },
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.server.address() as AddressInfo).port
  return {
    port,
    messages,
    authenticated,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
