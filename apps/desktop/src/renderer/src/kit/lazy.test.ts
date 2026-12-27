import { expect, it, vi } from 'vitest'
import { lazy } from './lazy'

it('loads once, when it is first needed, and again after a failure', async () => {
  const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('gone'))
  load.mockResolvedValue('engine')
  const engine = lazy(load)
  expect(load).not.toHaveBeenCalled()
  await expect(Promise.all([engine(), engine()])).rejects.toThrow('gone')
  expect(load).toHaveBeenCalledOnce()
  expect(await Promise.all([engine(), engine()])).toEqual(['engine', 'engine'])
  expect(load).toHaveBeenCalledTimes(2)
})
