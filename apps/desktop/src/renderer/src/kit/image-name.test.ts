import { describe, expect, it } from 'vitest'
import { imageFileName } from './image-name'

const at = new Date(2026, 11, 5, 9, 7, 3) // local time
const name = (name: string, type = '') => imageFileName({ name, type }, at)

describe('imageFileName', () => {
  it.each([
    ['cat.png', 'image/png', 'cat-20261205-090703.png'],
    ['My  holiday (1).JPG', 'image/jpeg', 'My-holiday-1-20261205-090703.jpg'],
    ['Übergrößen_é.webp', '', 'Übergrößen_é-20261205-090703.webp'],
    ['日本.gif', '', '日本-20261205-090703.gif'],
    ['a.b.svg', 'image/svg+xml', 'a-b-20261205-090703.svg'],
    ['../../etc/x.png', '', 'x-20261205-090703.png'],
    ['..\\x.png', '', 'x-20261205-090703.png'],
    ['[a](b).png', '', 'a-b-20261205-090703.png'],
    ['.png', 'image/png', 'image-20261205-090703.png'],
    ['', 'image/png', 'image-20261205-090703.png'],
    ['download', 'image/avif', 'download-20261205-090703.avif'],
    ['photo.jfif', 'image/jpeg', 'photo-20261205-090703.jpg'],
    ['x'.repeat(300) + '.png', '', `${'x'.repeat(60)}-20261205-090703.png`],
  ])('%s (%s) becomes %s', (original, type, expected) => {
    expect(name(original, type)).toBe(expected)
  })

  it.each([
    ['notes.md', 'text/markdown'],
    ['notes.txt', 'text/plain'],
    ['photo.tiff', 'image/tiff'],
    ['', ''],
  ])('%s (%s) is no image the app shows', (original, type) => {
    expect(name(original, type)).toBeNull()
  })
})
