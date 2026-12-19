import { describe, expect, it } from 'vitest'
import { safeNext, withNext } from './next-path'

const ID = '123e4567-e89b-42d3-a456-426614174000'

describe('safeNext', () => {
  it('acepta la página de una clase', () => {
    expect(safeNext(`/clases/${ID}`)).toBe(`/clases/${ID}`)
    expect(safeNext(`/clases/${ID.toUpperCase()}`)).toBe(`/clases/${ID.toUpperCase()}`)
  })

  it('acepta la clase con la camilla ya elegida', () => {
    expect(safeNext(`/clases/${ID}?camilla=${ID}`)).toBe(`/clases/${ID}?camilla=${ID}`)
  })

  it.each([
    ['', 'vacío'],
    ['/', 'la portada'],
    ['/admin', 'el panel'],
    ['/mis-reservas', 'otra página propia'],
    [`/clases/${ID}/`, 'barra final'],
    [`/clases/${ID}?x=1`, 'con otra query'],
    [`/clases/${ID}?camilla=x`, 'camilla que no es uuid'],
    [`/clases/${ID}?camilla=${ID}&x=1`, 'query extra'],
    [`/clases/${ID}?camilla=${ID}#a`, 'camilla con ancla'],
    [`/clases/${ID}#a`, 'con ancla'],
    [`/clases/${ID}\n`, 'salto de línea final'],
    [` /clases/${ID}`, 'espacio inicial'],
    [`//evil.com/clases/${ID}`, 'doble barra'],
    [`https://evil.com/clases/${ID}`, 'URL absoluta'],
    [`/\\evil.com`, 'barra invertida'],
    [`/admin/clases/${ID}`, 'página del panel con un uuid válido'],
    [`/otra/${ID}`, 'otra sección con un uuid válido'],
    [`/clase/${ID}`, 'nombre parecido'],
    ['/clases/no-es-uuid', 'id que no es uuid'],
    ['/clases/../admin', 'recorrido de directorios'],
    [`/clases/${ID}/../../admin`, 'recorrido tras el id'],
    ['javascript:alert(1)', 'esquema javascript'],
  ])('rechaza %j (%s)', (raw) => {
    expect(safeNext(raw)).toBeNull()
  })

  it.each([[null], [undefined], [42], [{}], [['/clases/x']]])('rechaza lo que no es texto: %j', (raw) => {
    expect(safeNext(raw)).toBeNull()
  })
})

describe('withNext', () => {
  it('agrega el destino codificado, o nada', () => {
    expect(withNext('/ingresar', `/clases/${ID}`)).toBe(`/ingresar?next=%2Fclases%2F${ID}`)
    expect(withNext('/ingresar', null)).toBe('/ingresar')
  })
})
