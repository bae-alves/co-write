// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { PdfRepository } from './repository'

/** A PDF with a page for every size, in points. */
function makePdf(...sizes: [width: number, height: number][]): Uint8Array {
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Count ${sizes.length}/Kids[${sizes.map((_, i) => `${i + 3} 0 R`).join(' ')}]>>`,
    ...sizes.map(([w, h]) => `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]/Resources<<>>>>`),
  ]
  let text = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const at = text.length
    text += `${i + 1} 0 obj${object}endobj\n`
    return `${String(at).padStart(10, '0')} 00000 n \n`
  })
  const table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}`
  const trailer = `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${text.length}\n%%EOF`
  return new TextEncoder().encode(text + table + trailer)
}

const readAsset = vi.fn<(path: string) => Promise<Uint8Array>>()
let pdfRepository: PdfRepository

// The real engine reads here, but in this thread. What draws in a browser is only counted.
beforeAll(async () => {
  vi.stubGlobal('DOMMatrix', class {})
  vi.stubGlobal('Path2D', class {})
  vi.stubGlobal('pdfjsWorker', await import('pdfjs-dist/build/pdf.worker.min.mjs'))
  const context = new Proxy({} as Record<string | symbol, unknown>, {
    get: (own, name) => (name in own ? own[name] : () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })),
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never)
  Object.assign(window, { api: { readAsset } })
  ;({ pdfRepository } = await import('./repository'))
})
afterEach(() => vi.stubGlobal('devicePixelRatio', 1))

const signal = () => new AbortController().signal

describe('pdf repository', () => {
  it('reads how many pages there are, and the shape of the first', async () => {
    readAsset.mockResolvedValue(makePdf([200, 300], [300, 200]))
    const file = await pdfRepository.open('docs/a.pdf')
    expect(readAsset).toHaveBeenCalledWith('docs/a.pdf')
    expect(file).toMatchObject({ pages: 2, ratio: 1.5 })
    file.close()
  })

  it('draws a page as wide as it is shown, sharp on any screen', async () => {
    readAsset.mockResolvedValue(makePdf([200, 300], [300, 200]))
    const file = await pdfRepository.open('a.pdf')
    const first = await file.draw(1, 400, signal())
    expect([first.canvas.width, first.canvas.height, first.ratio]).toEqual([400, 600, 1.5])
    vi.stubGlobal('devicePixelRatio', 2)
    const second = await file.draw(2, 600, signal())
    expect([second.canvas.width, second.canvas.height]).toEqual([1200, 800])
    file.close()
  })

  it('never makes a canvas too large to be drawn', async () => {
    readAsset.mockResolvedValue(makePdf([100, 14_400]))
    const file = await pdfRepository.open('long.pdf')
    const { canvas } = await file.draw(1, 1000, signal())
    expect(canvas.width * canvas.height).toBeLessThanOrEqual(2 ** 25)
    expect(canvas.height).toBeLessThanOrEqual(2 ** 15)
    expect(canvas.height / canvas.width).toBeCloseTo(144, 0)
    file.close()
  })

  it('stops drawing on request', async () => {
    readAsset.mockResolvedValue(makePdf([200, 300]))
    const file = await pdfRepository.open('a.pdf')
    await expect(file.draw(1, 400, AbortSignal.abort())).rejects.toThrow()
    const abort = new AbortController()
    const drawing = file.draw(1, 400, abort.signal)
    abort.abort()
    await expect(drawing).rejects.toThrow()
    file.close()
  })

  it('says what is wrong with other files', async () => {
    readAsset.mockResolvedValue(new TextEncoder().encode('hello'))
    await expect(pdfRepository.open('a.pdf')).rejects.toThrow('Invalid PDF structure')
    readAsset.mockRejectedValue(new Error('File too large: a.pdf'))
    await expect(pdfRepository.open('a.pdf')).rejects.toThrow('too large')
  })
})
