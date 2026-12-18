/** Único punto donde la web escribe en el log del servidor (el operador lo conecta a su sistema de errores). */
export function logError(context: string, error: unknown): void {
  // biome-ignore lint/suspicious/noConsole: es el logger de errores del servidor
  console.error(`[${context}]`, error)
}
