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
  release: vi.fn(),
  retain: vi.fn(),
  listeners: new Map<string, (event: unknown) => void>(),
  storage: new Map<string, unknown>(),
  browser: false
}))
vi.mock('@hermes/plugin-sdk', () => ({
  host: {
    requestProfile: mock.request,
    retainProfileSocket: mock.retain,
    onEvent: (key: string, fn: (event: unknown) => void) => {
      mock.listeners.set(key, fn)
      return () => mock.listeners.delete(key)
    },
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
vi.mock('./avatar-image', () => ({ normalizeAvatarImage: async () => 'data:image/png;base64,dGh1bWI=' }))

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
let version: number | undefined

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { hermesDesktop: {}, location: { search: '' } })
  server = 'b'
  local = 'a'
  version = undefined
  mock.retain.mockReset().mockReturnValue(mock.release.mockReset())
  poll = { state: 'ok' }
  mock.browser = false
  mock.storage.clear()
  mock.request.mockReset().mockImplementation(async (route, method, p) => {
    if (method === 'profiles.list' && route.connectionId === 'local') {
      return {
        install_id: local,
        profiles: [
          { name: 'work', display_name: 'Pilot', has_avatar: true },
          { name: 'other', has_avatar: true }
        ]
      }
    }
    if (method === 'profiles.get_asset') {
      return { found: true, data: 'data:image/jpeg;base64,b3JpZ2luYWw=' }
    }
    if (method !== 'desktop.chat' || p.profile !== 'default') {
      throw new Error('Wrong route')
    }
    switch (p.op) {
      case 'identify':
        return { state: 'ok', install: server, version }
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

it('holds the paired route, handles a push immediately and shares only selected bot thumbnails', async () => {
  version = 2
  startDesktopSharing()
  await enroll(selected)
  await vi.advanceTimersByTimeAsync(2)
  const notify = mock.listeners.get('desktop.chat.pending')!
  poll = claim
  notify({ connectionId: 'unrelated' })
  await vi.advanceTimersByTimeAsync(2)
  expect(mock.run).not.toHaveBeenCalled()
  notify({ connectionId: 'server' })
  await vi.advanceTimersByTimeAsync(5)
  expect(mock.run).toHaveBeenCalledOnce()
  expect(mock.retain).toHaveBeenCalledWith(expect.objectContaining({ connectionId: 'server', profile: 'default' }))
  expect(mock.request.mock.calls.filter(([, m]) => m === 'profiles.get_asset').map(([, , p]) => p.name)).toEqual([
    'work'
  ])
  expect(
    ops('poll')
      .map(([, , p]) => p.bots)
      .filter(Boolean)
  ).toEqual([[{ profile: 'work', title: 'Pilot', avatar: 'data:image/png;base64,dGh1bWI=' }]])
  expect(ops('poll').every(([, , p]) => p.version === 2)).toBe(true)
  await vi.advanceTimersByTimeAsync(4000)
  expect(mock.run).toHaveBeenCalledOnce()
  stopDesktopSharing()
  expect(mock.release).toHaveBeenCalledOnce()
  expect(mock.listeners.size).toBe(0)
})

it('keeps old gateways on the original poll payload', async () => {
  startDesktopSharing()
  await enroll(selected)
  await vi.advanceTimersByTimeAsync(4100)
  for (const [, , params] of ops('poll')) {
    expect(params).not.toHaveProperty('version')
    expect(params).not.toHaveProperty('bots')
  }
})

it('only a new thread can mint a visible session, then only the paired mapping can resume it', async () => {
  version = 2
  const thread = 'd'.repeat(32)
  const send = async (n: number, fresh = false, threadId = thread) => {
    const message = { ...claim, request: n.toString(16).padStart(32, '0'), thread: threadId, fresh }
    poll = message
    mock.listeners.get('desktop.chat.pending')!({ connectionId: 'server' })
    await vi.advanceTimersByTimeAsync(10)
  }
  startDesktopSharing()
  await enroll(selected)
  await vi.advanceTimersByTimeAsync(2)
  await send(1)
  expect(mock.run).not.toHaveBeenCalled()
  expect(ops('answer')[0][2]).toMatchObject({ failed: true })
  mock.run.mockImplementationOnce(async (_route, _id, _text, _live, _check, options) => {
    options.thread.reserve()
    options.thread.remember('local-only-session')
    await options.progress('begin')
    return 'finished'
  })
  await send(2, true)
  expect(ops('progress')[0][2]).toMatchObject({ device: id, text: 'begin' })
  expect(ops('answer')[1][2]).toMatchObject({ text: 'finished' })
  stopDesktopSharing()
  startDesktopSharing()
  await vi.advanceTimersByTimeAsync(5)
  expect(mock.run).toHaveBeenCalledOnce()
  await send(3)
  expect(mock.run.mock.calls[1][5].thread).toEqual({ session: 'local-only-session' })
  await send(4, false, 'local-only-session')
  expect(mock.run).toHaveBeenCalledTimes(2)
  expect(JSON.stringify(mock.request.mock.calls)).not.toContain('local-only-session')
  await unshare()
  expect(mock.storage.size).toBe(0)
})

it('does not mint a replacement after losing the create acknowledgement', async () => {
  version = 2
  const first = { ...claim, fresh: true, thread: 'e'.repeat(32) }
  poll = first
  mock.run.mockImplementationOnce(async (_route, _id, _text, _live, _check, options) => {
    options.thread.reserve()
    throw new Error('private local diagnostic')
  })
  startDesktopSharing()
  await enroll(selected)
  await vi.advanceTimersByTimeAsync(2)
  const second = { ...first, request: 'f'.repeat(32) }
  poll = second
  await vi.advanceTimersByTimeAsync(4000)
  expect(mock.run).toHaveBeenCalledOnce()
  expect(ops('answer')[1][2]).toMatchObject({ failed: true })
  expect(JSON.stringify(mock.request.mock.calls)).not.toContain('private local diagnostic')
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

it.each(['running', 'done', 'unknown', 'removed'])(
  'reconciles a missing answer ACK when the request is %s',
  async state => {
    const request = mock.request.getMockImplementation()!
    mock.request.mockImplementation(async (route, method, p) => {
      if (p.op === 'answer' && ops('answer').length === 1) {
        throw new Error('network lost')
      }
      if (p.op === 'status') {
        return { state }
      }
      return request(route, method, p)
    })
    poll = claim
    startDesktopSharing()
    await enroll(selected)
    await vi.advanceTimersByTimeAsync(2100)
    expect(ops('status')[0][2]).toMatchObject({ request: claim.request, device: id })
    expect(ops('answer')).toHaveLength(state === 'running' ? 2 : 1)
    if (state === 'running') {
      expect(ops('answer')[1][2]).toEqual(ops('answer')[0][2])
    }
    expect(mock.run).toHaveBeenCalledOnce()
  }
)

it('after a lost ACK the web app only reads the original request', async () => {
  const pending = sendDesktopMessage(id, 'work', 'Hello')
  await vi.advanceTimersByTimeAsync(10)
  mock.request.mockResolvedValueOnce({ state: 'done', text: 'Done' })
  await vi.advanceTimersByTimeAsync(3500)
  expect(await pending).toBe('Done')
  expect(ops('send')).toHaveLength(1)
  expect(ops('status')[0][2].request).toBe(ops('send')[0][2].request)
})
