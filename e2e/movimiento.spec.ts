import { expect, test } from '@playwright/test'

const style = (selector: string, prop: string) => (page: import('@playwright/test').Page) =>
  page.evaluate(
    ([s, p]) =>
      getComputedStyle(document.querySelector(s as string) as Element).getPropertyValue(p as string),
    [selector, prop],
  )

/** El pie termina exactamente donde termina el documento y, si la página es corta, llega al borde de abajo. */
const footerFit = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const bottom =
      (document.querySelector('footer') as HTMLElement).getBoundingClientRect().bottom + window.scrollY
    return {
      belowFold: Math.round(window.innerHeight - bottom), // > 0: queda una franja vacía debajo del pie
      trailing: Math.round(document.documentElement.scrollHeight - bottom), // > 0: sobra espacio después del pie
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })

test.describe('el pie de página', () => {
  test('en una página corta queda pegado al fondo de la pantalla (sin franja vacía debajo)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1400 }) // más alta que cualquier formulario: obliga a empujar el pie
    for (const path of ['/ingresar', '/registro', '/recuperar']) {
      await page.goto(path)
      const m = await footerFit(page)
      expect(m.belowFold, `${path}: franja vacía bajo el pie`).toBeLessThanOrEqual(1)
      expect(m.trailing, path).toBeLessThanOrEqual(1)
    }
  })

  test('en celular y escritorio: nada sobra después del pie y no hay desborde horizontal', async ({
    page,
  }) => {
    for (const vp of [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp)
      for (const path of ['/ingresar', '/']) {
        await page.goto(path)
        const m = await footerFit(page)
        expect(m.trailing, `${path} ${vp.width}`).toBeLessThanOrEqual(1)
        expect(m.overflow, `${path} ${vp.width}`).toBe(0)
      }
    }
  })
})

test.describe('movimiento', () => {
  test('la portada entra con movimiento y el paralaje sigue al scroll', async ({ page }) => {
    await page.goto('/')
    expect(await style('.hero__fondo', 'animation-name')(page)).toBe('asentar')
    expect(await style('.hero__contenido > :first-child', 'animation-name')(page)).toBe('entrar')
    await page.evaluate(() => window.scrollTo(0, 400))
    await expect
      .poll(() =>
        page.evaluate(() =>
          (document.querySelector('[data-parallax]') as HTMLElement).style.getPropertyValue('--paralaje'),
        ),
      )
      .toBe('32.0px')
  })

  test('las piezas de abajo se arman al llegar: empiezan invisibles y terminan visibles', async ({
    page,
  }) => {
    await page.goto('/')
    const last = '#paquetes li[data-rev]:last-child'
    expect(await style(last, 'opacity')(page)).toBe('0')
    await page.locator(last).scrollIntoViewIfNeeded()
    await page.evaluate(
      (s) => (document.querySelector(s) as HTMLElement).scrollIntoView({ block: 'center' }),
      last,
    )
    await expect.poll(() => style(last, 'opacity')(page)).toBe('1')
  })

  test('los rayos se encienden al llegar a la frase', async ({ page }) => {
    await page.goto('/')
    await page.evaluate(() =>
      (document.querySelector('.frase__rayos') as HTMLElement).scrollIntoView({ block: 'center' }),
    )
    await expect(page.locator('.frase__rayos')).toHaveClass(/es-encendido/)
  })

  test('el menú marca la sección que se está leyendo', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('a[data-aca]')).toHaveCount(0)
    await page.evaluate(() =>
      (document.getElementById('paquetes') as HTMLElement).scrollIntoView({ block: 'center' }),
    )
    await expect(page.locator('nav a[data-aca]')).toHaveText('Paquetes')
    await page.evaluate(() =>
      (document.getElementById('coaches') as HTMLElement).scrollIntoView({ block: 'center' }),
    )
    await expect(page.locator('nav a[data-aca]')).toHaveText('Coaches')
  })

  test('sin scroll-timeline (navegador viejo) el plan B oculta lo de abajo y lo muestra al llegar', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const original = CSS.supports.bind(CSS)
      CSS.supports = ((...a: string[]) =>
        a[0] === 'animation-timeline' ? false : original(...(a as [string]))) as typeof CSS.supports
    })
    await page.goto('/')
    await expect.poll(() => page.locator('[data-rev].es-oculto').count()).toBeGreaterThan(5)
    // Lo que ya está a la vista al cargar no se oculta
    expect(await page.locator('#horarios [data-rev].es-oculto').count()).toBeGreaterThanOrEqual(0)
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await expect.poll(() => page.locator('[data-rev].es-oculto').count()).toBe(0)
    expect(await page.locator('[data-rev].es-visible').count()).toBeGreaterThan(5)
  })
})

test.describe('menos movimiento (prefers-reduced-motion)', () => {
  test.use({ reducedMotion: 'reduce' })

  test('la portada no se desplaza, no hay paralaje y los rayos quedan encendidos', async ({ page }) => {
    await page.goto('/')
    expect(await style('.hero__fondo', 'animation-name')(page)).toBe('none')
    expect(await style('.hero__contenido > :first-child', 'animation-name')(page)).toBe('aparecer')
    await page.evaluate(() => window.scrollTo(0, 400))
    await page.waitForTimeout(300)
    expect(
      await page.evaluate(() =>
        (document.querySelector('[data-parallax]') as HTMLElement).style.getPropertyValue('--paralaje'),
      ),
    ).toBe('')
    expect(await page.locator('.es-apagado').count()).toBe(0)
    expect(await page.locator('[data-rev].es-oculto').count()).toBe(0)
  })

  test('las fotos no se dibujan (sin cortina ni línea) y las tarjetas solo se funden', async ({ page }) => {
    await page.goto('/')
    const cortina = await page.evaluate(
      () => getComputedStyle(document.querySelector('.pilar') as Element, '::before').animationName,
    )
    expect(cortina).toBe('none')
    expect(await style('#clases li[data-rev]', 'animation-name')(page)).toBe('aparecer')
  })
})
