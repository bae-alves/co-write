// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { useExport } from './model'
import { ExportNoticeView } from './view'

beforeEach(() => useExport.setState(useExport.getInitialState(), true))
afterEach(cleanup)

it('says what is going on, and raises its voice only when it failed', () => {
  const { container, rerender } = render(<ExportNoticeView />)
  expect(container.textContent).toBe('')
  const { go } = useExport.getState()
  go({ tag: 'working' })
  rerender(<ExportNoticeView />)
  expect(screen.getByRole('status').textContent).toBe('Exporting…')
  go({ tag: 'told', notice: 'Exported as PDF', failed: false })
  rerender(<ExportNoticeView />)
  expect(screen.getByRole('status').textContent).toBe('Exported as PDF')
  go({ tag: 'idle' })
  go({ tag: 'working' })
  go({ tag: 'told', notice: 'Not exported: no', failed: true })
  rerender(<ExportNoticeView />)
  expect(screen.getByRole('alert').textContent).toBe('Not exported: no')
})
