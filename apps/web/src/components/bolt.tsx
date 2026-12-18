/** El rayo de la marca: un detalle que se repite en títulos y acentos. */
export function Bolt({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className} fill="currentColor">
      <path d="M13.5 2 4 14h6.2L9 22l10-13h-6.3z" />
    </svg>
  )
}
