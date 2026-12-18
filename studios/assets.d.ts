// Las fotos importadas (`import hero from './assets/sala.jpg'`) llegan como imagen estática de Next.
// Este archivo solo lo ve el chequeo de tipos de la raíz; la web usa los tipos de Next.
declare module '*.jpg' {
  const image: import('@pilates/studio').StudioImage
  export default image
}
declare module '*.jpeg' {
  const image: import('@pilates/studio').StudioImage
  export default image
}
declare module '*.png' {
  const image: import('@pilates/studio').StudioImage
  export default image
}
declare module '*.webp' {
  const image: import('@pilates/studio').StudioImage
  export default image
}
