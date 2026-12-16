import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { sendDesktopMessage } from './desktop-peers'
import {
  enroll,
  gateways,
  sharingStatus,
  startDesktopSharing,
  stopDesktopSharing,
  unshare
} from './desktop-share-service'

const mock = vi.hoisted(() => ({
  request: vi.fn(),
  run: vi.fn(),
  storage: new Map<string, unknown>(),
  browser: false
}))
vi.mock('@hermes/plugin-sdk', () => ({
  host: {
    requestProfile: mock.request,
    connections: async () => [
      { id: 'local', kind: 'local' },
      { id: 'server', label: 'Gateway', kind: 'remote' },
      { id: 'shell', kind: 'ssh' }
    ]
  }
}))
vi.mock('./shared', () => ({
  isBrowserBotHost: () => mock.browser,
  getPluginCtx: () => ({
    storage: {
      get: (k: string) => mock.storage.get(k),
      set: (k: string, v: unknown) => mock.storage.set(k, structuredClone(v)),
      remove: (k: string) => mock.storage.delete(k)
    }
  })
}))
vi.mock('./desktop-peer-run', () => ({ runDesktopChat: mock.run }))

const selected = {
  name: 'Desktop',
  gateway: 'server',
  label: 'Gateway',
  local: 'a',
  bots: [{ profile: 'work', title: 'A' }]
}
const id = 'b'.repeat(32)
const claim = { state: 'claimed', request: id, target: 'work', text: 'Hello' }
const ops = (op: string) => mock.request.mock.calls.filter(([, method, p]) => method === 'desktop.chat' && p.op === op)
let poll: { state: string } = { state: 'ok' }
let server = 'b'
let local = 'a'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { hermesDesktop: {}, location: { search: '' } })
  server = 'b'
  local = 'a'
  poll = { state: 'ok' }
  mock.browser = false
  mock.storage.clear()
  mock.request.mockReset().mockImplementation(async (route, method, p) => {
    if (method === 'profiles.list' && route.connectionId === 'local') {
      return { install_id: local, profiles: [{ name: 'work' }, { name: 'other' }] }
    }
    if (method !== 'desktop.chat' || p.profile !== 'default') {
      throw new Error('Wrong route')
    }
    switch (p.op) {
      case 'identify':
        return { state: 'ok', install: server }
      case 'enroll':
        return { state: 'ok', device: id, key: 'c'.repeat(64) }
      case 'poll':
        return poll
      case 'status':
        return { state: 'running' }
      case 'send':
        throw new Error('ACK lost')
      default:
        return { state: 'ok' }
    }
  })
  mock.run.mockReset().mockResolvedValue('Reply')
})
afterEach(() => {
  stopDesktopSharing()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('shares only on a native Desktop after explicit opt-in, with a single enrollment across reloads', async () => {
  mock.browser = true
  startDesktopSharing()
  expect(await enroll(selected)).toBe(false)
  mock.browser = false
  startDesktopSharing()
  await vi.advanceTimersByTimeAsync(8000)
  expect(mock.request).not.toHaveBeenCalled()
  expect(await gateways()).toEqual([{ id: 'server', label: 'Gateway' }])
  expect(await Promise.all([enroll(selected), enroll(selected)])).toEqual([true, false])
  await vi.advanceTimersByTimeAsync(1)
  expect(sharingStatus().state).toBe('online')
  stopDesktopSharing()
  startDesktopSharing()
  await vi.advanceTimersByTimeAsync(1)
  expect(ops('enroll')).toHaveLength(1)
  expect(ops('poll')).toHaveLength(2)
  expect(ops('enroll')[0][2].bots).toEqual(selected.bots)
  expect(sharingStatus()).not.toHaveProperty('key')
})

it('forgets a revoked pairing, including across a restart', async () => {
  startDesktopSharing()
  await enroll(selected)
  await vi.advanceTimersByTimeAsync(1)
  poll = { state: 'removed' }
  await vi.advanceTimersByTimeAsync(12000)
  expect(sharingStatus().state).toBe('removed')
  expect(mock.storage.size).toBe(0)
  stopDesktopSharing()
  startDesktopSharing()
  await vi.advanceTimersByTimeAsync(16000)
  expect(ops('poll')).toHaveLength(2)
  expect(ops('enroll')).toHaveLength(1)
})

it.each(['remote', 'local'])('rejects a replaced %s installation without silently re-pairing', async which => {
  startDesktopSharing()
  await enroll(selected)
  await vi.advanceTimersByTimeAsync(1)
  stopDesktopSharing()
  if (which === 'remote') {
    server = 'new'
  } else {
    local = 'new'
  }
  startDesktopSharing()
  await vi.advanceTimersByTimeAsync(9000)
  expect(sharingStatus().state).toBe('changed')
  expect(ops('poll')).toHaveLength(1)
  expect(ops('enroll')).toHaveLength(1)
})

it('will not forward a non-selected target, and reports only the exact selected reply', async () => {
  startDesktopSharing()
  const other = { ...claim, target: 'other' }
  poll = other
  await enroll(selected)
  await vi.advanceTimersByTimeAsync(1)
  expect(mock.run).not.toHaveBeenCalled()
  poll = claim
  await vi.advanceTimersByTimeAsync(4000)
  expect(mock.run).toHaveBeenCalledTimes(1)
  expect(mock.run.mock.calls[0][0]).toEqual({
    connectionId: 'local',
    mode: 'local',
    profile: 'work',
    targetProfile: 'work'
  })
  expect(ops('answer')[0][2]).toMatchObject({ device: id, request: id, text: 'Reply' })
  await unshare()
  expect(await mock.run.mock.calls[0][4]()).toBe(false)
  expect(ops('leave')).toHaveLength(1)
})

it('after a lost ACK the web app only reads the original request', async () => {
  const pending = sendDesktopMessage(id, 'work', 'Hello')
  await vi.advanceTimersByTimeAsync(10)
  mock.request.mockResolvedValueOnce({ state: 'done', text: 'Done' })
  await vi.advanceTimersByTimeAsync(3500)
  expect(await pending).toBe('Done')
  expect(ops('send')).toHaveLength(1)
  expect(ops('status')[0][2].request).toBe(ops('send')[0][2].request)
})
