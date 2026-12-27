// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { assetRepository } from './repository'

describe('embed', () => {
  it.each([
    ['a.png', 'image/png'],
    ['b/PHOTO.JPG', 'image/jpeg'],
    ['v1.2.svg', 'image/svg+xml'],
    ['favicon.ico', 'image/x-icon'],
  ])('%s holds its bytes as %s', async (path, type) => {
    expect(await assetRepository.embed(path, new Uint8Array([1, 2, 255]))).toBe(
      `data:${type};base64,AQL/`,
    )
  })
})
