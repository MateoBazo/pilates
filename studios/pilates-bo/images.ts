import type { StudioImages } from '@pilates/studio'
import texture from './assets/cemento.jpg'
import flexibility from './assets/flexibilidad.jpg'
import strength from './assets/fuerza.jpg'
import moment from './assets/plancha.jpg'
import endurance from './assets/resistencia.jpg'
import hero from './assets/sala.jpg'

/** Fotos de la página principal de este estudio. Las que falten se reemplazan por bloques de color. */
const images: StudioImages = { hero, texture, flexibility, strength, endurance, moment }
export default images
