// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const checkServer = vi.hoisted(() => vi.fn(async () => {}))
const openDialog = vi.hoisted(() => vi.fn())
vi.mock('./intent', () => ({ serverStatusIntents: { checkServer } }))
vi.mock('@/features/workbench/intent', () => ({ workbenchIntents: { openDialog } }))

import { useServerStatus } from './model'
import { ServerStatusView } from './view'

const instance = { auth: 'accounts', oauth: [] } as const
const url = 'https://write.example.org'

beforeEach(() => {
  useServerStatus.setState(useServerStatus.getInitialState(), true)
  checkServer.mockClear()
  openDialog.mockClear()
})
afterEach(cleanup)

describe('ServerStatusView', () => {
  it('offers to connect while no server is chosen', () => {
    useServerStatus.getState().go({ tag: 'none' })
    render(<ServerStatusView />)
    fireEvent.click(screen.getByRole('button', { name: /Connect/ }))
    expect(openDialog).toHaveBeenCalledWith('server')
  })

  it('renders whatever state the model holds', () => {
    useServerStatus.getState().go({ tag: 'checking', url, instance: null })
    useServerStatus.getState().go({ tag: 'online', url, instance, version: '1.0.0', checkedAt: 1 })
    render(<ServerStatusView />)
    expect(screen.getByRole('status').textContent).toBe('write.example.org (v1.0.0)')
  })

  it('turns clicks into intents', () => {
    useServerStatus.getState().go({ tag: 'checking', url, instance: null })
    useServerStatus.getState().go({ tag: 'offline', url, instance, reason: 'down', checkedAt: 1 })
    render(<ServerStatusView />)
    fireEvent.click(screen.getByRole('button', { name: 'Check server' }))
    expect(checkServer).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('status'))
    expect(openDialog).toHaveBeenCalledWith('server')
  })

  it('disables the check while checking', () => {
    useServerStatus.getState().go({ tag: 'checking', url, instance: null })
    render(<ServerStatusView />)
    const check = screen.getByRole('button', { name: 'Check server' }) as HTMLButtonElement
    expect(check.disabled).toBe(true)
  })
})
