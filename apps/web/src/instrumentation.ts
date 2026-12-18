/** Se ejecuta una vez al arrancar el servidor de Next. El envío de avisos solo existe en el runtime de Node. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startOutboxWorker } = await import('./lib/outbox-worker')
    startOutboxWorker()
  }
}
