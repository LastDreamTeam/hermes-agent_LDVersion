import { atom, type WritableAtom } from 'nanostores'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { dispatchNativeNotification, notify, requestGatewayForAgent } = vi.hoisted(() => ({
  dispatchNativeNotification: vi.fn(),
  notify: vi.fn(),
  requestGatewayForAgent: vi.fn()
}))

vi.mock('@/app/routes', () => ({ INBOX_ROUTE: '/inbox' }))
vi.mock('@/store/connections', () => ({ $activeConnectionId: atom<null | string>('local') }))
vi.mock('@/store/gateway', () => ({ requestGatewayForAgent }))
vi.mock('@/store/profile', () => ({ $activeGatewayProfile: atom('default'), $profilesByConnection: atom(new Map()) }))
vi.mock('@/store/session', () => ({ $gatewayState: atom('open') }))
vi.mock('@/store/native-notifications', () => ({ dispatchNativeNotification }))
vi.mock('@/store/notifications', () => ({ notify }))

import { $connectionsRegistry } from '@/store/connection-registry-state'
import { $activeConnectionId as activeConnectionId } from '@/store/connections'
import { $fleetRoster } from '@/store/fleet-roster'
import { notifySessionsChanged } from '@/store/live-sync'
import { $activeGatewayProfile, $profilesByConnection } from '@/store/profile'
import { $gatewayState } from '@/store/session'
import type { ProfileInfo } from '@/types/hermes'

import {
  $inboxAvailable,
  $inboxItems,
  $inboxLoaded,
  $inboxLoadError,
  $inboxSources,
  $inboxUnreadCount,
  _resetInboxForTests,
  type InboxItem,
  markInboxItemRead,
  refreshInbox,
  watchInbox
} from './inbox'

// The real atom is read-only; the mock above is writable so tests can switch source.
const $activeConnectionId = activeConnectionId as WritableAtom<null | string>

const profile = (name: string) => ({ name }) as ProfileInfo

const item = (id: string, over: Partial<InboxItem> = {}): InboxItem => ({
  delivered_at: 1_700_000_000,
  job_id: `job-${id}`,
  job_name: `Job ${id}`,
  preview: `result ${id}`,
  running: false,
  session_id: id,
  unread: true,
  ...over
})

function serveList(items: InboxItem[]) {
  requestGatewayForAgent.mockImplementationOnce(async () => ({
    items,
    unread_count: items.filter(entry => entry.unread).length
  }))
}

beforeEach(() => {
  $connectionsRegistry.set(null)
  $fleetRoster.set(null)
  $activeConnectionId.set('local')
  $activeGatewayProfile.set('default')
  $profilesByConnection.set(new Map())
  $gatewayState.set('open')
  _resetInboxForTests()
  dispatchNativeNotification.mockReset()
  notify.mockReset()
  requestGatewayForAgent.mockReset()
})

describe('inbox store', () => {
  it('deduplicates backend aliases on the selected machine and ignores unserved profiles', async () => {
    $activeConnectionId.set('remote')
    $profilesByConnection.set(new Map([['remote', ['alias', 'twin', 'blocked'].map(profile)]]))
    $fleetRoster.set({
      sources: [],
      agents: ['alias', 'twin', 'blocked', 'unknown'].map(name => ({
        profile: name,
        connectionId: 'remote',
        connectionLabel: 'Remote',
        connectionKind: 'ssh' as const,
        handle: name,
        reachable: name !== 'blocked',
        targetProfile: name === 'alias' || name === 'twin' ? 'owner' : name
      }))
    })
    serveList([item('shared')])
    await refreshInbox()
    expect(requestGatewayForAgent).toHaveBeenCalledTimes(1)
    expect(requestGatewayForAgent).toHaveBeenCalledWith('remote', 'owner', 'inbox.list', { limit: 200 })
    expect($inboxSources.get()).toMatchObject([{ profile: 'owner', displayProfile: 'alias', unread: 1 }])
    requestGatewayForAgent.mockResolvedValueOnce({})
    await markInboxItemRead($inboxItems.get()[0])
    expect(requestGatewayForAgent).toHaveBeenLastCalledWith('remote', 'owner', 'inbox.read', {
      read: true,
      session_id: 'shared'
    })
  })

  it('restricts a fixed SSH connection to its single backend owner and drops a removed connection', async () => {
    $activeConnectionId.set('ssh-test')
    $profilesByConnection.set(new Map([['ssh-test', [profile('default'), profile('staff')]]]))
    const registry = { version: 1, primary: 'ssh-test', secureTokenStorage: true }
    $connectionsRegistry.set({
      ...registry,
      connections: [
        { id: 'ssh-test', kind: 'ssh', label: 'SSH', tokenPreview: null, tokenSet: false, remoteProfile: 'staff' }
      ]
    })
    serveList([item('only')])
    const stop = watchInbox()
    try {
      await vi.waitFor(() => expect($inboxUnreadCount.get()).toBe(1))
      expect(requestGatewayForAgent).toHaveBeenCalledTimes(1)
      expect(requestGatewayForAgent).toHaveBeenCalledWith('ssh-test', 'staff', 'inbox.list', { limit: 200 })
      const row = $inboxItems.get()[0]
      $connectionsRegistry.set({ ...registry, connections: [] })
      expect($inboxItems.get()).toEqual([])
      await markInboxItemRead(row)
      expect(requestGatewayForAgent).toHaveBeenCalledTimes(1)
    } finally {
      stop()
    }
  })

  it('limits a pinned peer to the requested owner and rejects cross-machine pop-outs', async () => {
    $profilesByConnection.set(new Map([['local', [profile('default'), profile('staff')]]]))
    try {
      vi.stubGlobal('window', { location: { search: '?peer=1&profileWindow=1&connectionId=local&profile=staff' } })
      serveList([item('only')])
      await refreshInbox()
      expect(requestGatewayForAgent).toHaveBeenCalledTimes(1)
      expect(requestGatewayForAgent).toHaveBeenCalledWith('local', 'staff', 'inbox.list', { limit: 200 })
      vi.stubGlobal('window', { location: { search: '?win=secondary&connectionId=elsewhere&profile=staff' } })
      await refreshInbox()
      expect($inboxItems.get()).toEqual([])
      expect(requestGatewayForAgent).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('does not open the active profile when an authoritative inventory is empty', async () => {
    $profilesByConnection.set(new Map([['local', []]]))
    await refreshInbox()
    expect(requestGatewayForAgent).not.toHaveBeenCalled()
    expect($inboxLoadError.get()).toBe(true)
  })

  it('keeps Retry reachable through an outage without exposing the previous connection', async () => {
    serveList([item('private')])
    await refreshInbox()
    $activeConnectionId.set('other')
    requestGatewayForAgent.mockRejectedValueOnce(new Error('offline'))
    await refreshInbox()
    expect($inboxAvailable.get()).toBe(true)
    expect($inboxItems.get()).toEqual([])
    expect($inboxLoadError.get()).toBe(true)
    serveList([item('recovered')])
    await refreshInbox()
    expect($inboxItems.get()[0].session_id).toBe('recovered')
    expect(notify).not.toHaveBeenCalled()
  })

  it('merges only the current connection, and routes a colliding run ID to its actual agent', async () => {
    $profilesByConnection.set(
      new Map([
        ['local', [profile('default'), profile('work')]],
        ['other', [profile('private')]]
      ])
    )
    serveList([item('same')])
    serveList([item('same', { delivered_at: 1_800_000_000 })])
    await refreshInbox()
    expect(requestGatewayForAgent.mock.calls.map(call => call.slice(0, 2))).toEqual([
      ['local', 'default'],
      ['local', 'work']
    ])
    expect($inboxItems.get().map(row => row.profile)).toEqual(['work', 'default'])
    expect($inboxUnreadCount.get()).toBe(2)

    requestGatewayForAgent.mockResolvedValueOnce({})
    const stale = $inboxItems.get()[0]
    await markInboxItemRead(stale)
    expect(requestGatewayForAgent).toHaveBeenLastCalledWith('local', 'work', 'inbox.read', {
      read: true,
      session_id: 'same'
    })
    expect($inboxItems.get().map(row => row.unread)).toEqual([false, true])
    expect($inboxUnreadCount.get()).toBe(1)

    $activeConnectionId.set('new')
    $profilesByConnection.set(new Map([['new', [profile('work')]]]))
    serveList([item('same')])
    await refreshInbox()
    await markInboxItemRead(stale)
    expect($inboxUnreadCount.get()).toBe(1)
    expect(requestGatewayForAgent).toHaveBeenLastCalledWith('new', 'work', 'inbox.list', { limit: 200 })
  })

  it('publishes other agents while a slow one is pending and drops removed owners before late replies', async () => {
    $profilesByConnection.set(new Map([['local', [profile('default'), profile('work'), profile('slow')]]]))
    let release!: () => void
    requestGatewayForAgent.mockRejectedValueOnce(new Error('permission_denied'))
    serveList([item('good')])
    requestGatewayForAgent.mockImplementationOnce(
      () => new Promise(resolve => (release = () => resolve({ items: [item('late')], unread_count: 1 })))
    )
    const stop = watchInbox()
    try {
      await vi.waitFor(() => expect($inboxItems.get().map(row => row.session_id)).toEqual(['good']))
      // No global barrier: a newly served owner can complete while the original slow read is pending.
      serveList([item('new')])
      $profilesByConnection.set(new Map([['local', [profile('work'), profile('slow'), profile('added')]]]))
      await vi.waitFor(() => expect($inboxUnreadCount.get()).toBe(2))
      $profilesByConnection.set(new Map([['local', [profile('work')]]]))
      release()
      await new Promise(resolve => setTimeout(resolve, 0))
      expect($inboxItems.get().map(row => row.session_id)).toEqual(['good'])
      expect($inboxUnreadCount.get()).toBe(1)
      expect(notify).not.toHaveBeenCalled()
    } finally {
      stop()
    }
  })

  it('coalesces notices by owner and drops a previously available mailbox on denial', async () => {
    vi.useFakeTimers()
    $profilesByConnection.set(new Map([['local', [profile('default'), profile('work')]]]))
    serveList([item('A')])
    serveList([item('B')])
    const stop = watchInbox()
    try {
      await vi.advanceTimersByTimeAsync(0)
      expect($inboxUnreadCount.get()).toBe(2)
      requestGatewayForAgent.mockRejectedValueOnce(new Error('permission_denied'))
      notifySessionsChanged({ profiles: ['default'] }, { connectionId: 'elsewhere' })
      notifySessionsChanged({ profiles: ['work'] }, { connectionId: 'local' })
      notifySessionsChanged({ profiles: ['work'] }, { connectionId: 'local' })
      await vi.advanceTimersByTimeAsync(1600)
      expect(requestGatewayForAgent).toHaveBeenCalledTimes(3)
      expect(requestGatewayForAgent).toHaveBeenLastCalledWith('local', 'work', 'inbox.list', { limit: 200 })
      expect($inboxItems.get().map(row => row.session_id)).toEqual(['A'])
      expect($inboxUnreadCount.get()).toBe(1)
    } finally {
      stop()
      vi.useRealTimers()
    }
  })

  it('notifies only for unread runs that finish after the first list (the baseline)', async () => {
    // Launch: two unread results already waiting, one run still going.
    serveList([item('a'), item('b'), item('c', { running: true })])
    await refreshInbox()

    expect($inboxAvailable.get()).toBe(true)
    expect($inboxUnreadCount.get()).toBe(3)
    expect(notify).not.toHaveBeenCalled()
    expect(dispatchNativeNotification).not.toHaveBeenCalled()

    // c finishes and d lands; a and b are still listed and must not re-announce.
    serveList([item('d'), item('c'), item('a'), item('b')])
    await refreshInbox()

    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0].message).toContain('Open the Inbox')
    expect(dispatchNativeNotification).toHaveBeenCalledTimes(1)
    expect(dispatchNativeNotification.mock.calls[0][0]).toMatchObject({
      activate: '/inbox',
      global: true,
      kind: 'inbox'
    })

    // The same list again is not news.
    serveList([item('d'), item('c'), item('a'), item('b')])
    await refreshInbox()

    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('rolls an optimistic read back when inbox.read fails, and keeps it through a stale page', async () => {
    serveList([item('a'), item('b')])
    await refreshInbox()

    requestGatewayForAgent.mockRejectedValueOnce(new Error('boom'))
    await expect(markInboxItemRead($inboxItems.get()[0])).rejects.toThrow('boom')

    expect($inboxItems.get().find(entry => entry.session_id === 'a')?.unread).toBe(true)
    expect($inboxUnreadCount.get()).toBe(2)

    // A successful read whose ack races an older list page that still says unread.
    let ack!: () => void
    requestGatewayForAgent.mockImplementationOnce(() => new Promise(resolve => (ack = () => resolve({}))))
    const write = markInboxItemRead($inboxItems.get()[0])

    expect($inboxUnreadCount.get()).toBe(1)

    serveList([item('a'), item('b')])
    await refreshInbox()

    expect($inboxItems.get().find(entry => entry.session_id === 'a')?.unread).toBe(false)
    expect($inboxUnreadCount.get()).toBe(1)
    ack()
    await write
    expect(requestGatewayForAgent).toHaveBeenCalledWith('local', 'default', 'inbox.read', {
      read: true,
      session_id: 'a'
    })
  })

  it('hides the inbox on a backend without inbox.list, with no error toast', async () => {
    serveList([item('a')])
    await refreshInbox()
    expect($inboxAvailable.get()).toBe(true)

    requestGatewayForAgent.mockRejectedValueOnce(Object.assign(new Error('unknown method'), { code: -32601 }))
    await refreshInbox()

    expect($inboxAvailable.get()).toBe(false)
    expect($inboxItems.get()).toEqual([])
    expect($inboxUnreadCount.get()).toBe(0)
    expect(notify).not.toHaveBeenCalled()
  })

  it('coalesces refreshes requested while one is in flight into a single follow-up', async () => {
    let release!: () => void
    requestGatewayForAgent.mockImplementationOnce(
      () => new Promise(resolve => (release = () => resolve({ items: [], unread_count: 0 })))
    )
    serveList([item('a')])

    const first = refreshInbox()
    void refreshInbox()
    void refreshInbox()
    release()
    await first

    expect(requestGatewayForAgent).toHaveBeenCalledTimes(2)
    expect($inboxItems.get().map(entry => entry.session_id)).toEqual(['a'])
  })

  it('routes inbox.list and inbox.read through the active connection, not the profile name alone', async () => {
    $activeConnectionId.set('homelab')
    $activeGatewayProfile.set('marina')
    serveList([item('a')])
    await refreshInbox()
    requestGatewayForAgent.mockResolvedValueOnce({})
    await markInboxItemRead($inboxItems.get()[0])

    expect(requestGatewayForAgent).toHaveBeenNthCalledWith(1, 'homelab', 'marina', 'inbox.list', { limit: 200 })
    expect(requestGatewayForAgent).toHaveBeenNthCalledWith(2, 'homelab', 'marina', 'inbox.read', {
      read: true,
      session_id: 'a'
    })
  })

  it('drops the old scope at once on a switch, and its late reply neither paints nor announces', async () => {
    const stop = watchInbox()
    serveList([item('a')])
    await refreshInbox()
    expect($inboxItems.get()).toHaveLength(1)

    let releaseA!: () => void
    requestGatewayForAgent.mockImplementationOnce(
      () => new Promise(resolve => (releaseA = () => resolve({ items: [item('late'), item('a')], unread_count: 2 })))
    )
    const pending = refreshInbox()

    $activeGatewayProfile.set('work')

    expect($inboxItems.get()).toEqual([])
    expect($inboxUnreadCount.get()).toBe(0)

    serveList([item('b')])
    releaseA()
    await pending

    expect(notify).not.toHaveBeenCalled()
    expect($inboxItems.get().map(entry => entry.session_id)).toEqual(['b'])
    stop()
  })

  it('asks for the whole server window so every counted unread run is listed', async () => {
    serveList([item('a')])
    await refreshInbox()

    expect(requestGatewayForAgent).toHaveBeenCalledWith('local', 'default', 'inbox.list', { limit: 200 })
  })

  it('flags a failed first load (not a missing method) and clears it once a list lands', async () => {
    requestGatewayForAgent.mockRejectedValueOnce(new Error('socket hang up'))
    await refreshInbox()

    expect($inboxLoaded.get()).toBe(false)
    expect($inboxLoadError.get()).toBe(true)

    serveList([item('a')])
    await refreshInbox()

    expect($inboxLoaded.get()).toBe(true)
    expect($inboxLoadError.get()).toBe(false)

    // A failure after a landed list keeps the list and raises no error state.
    requestGatewayForAgent.mockRejectedValueOnce(new Error('socket hang up'))
    await refreshInbox()
    expect($inboxLoadError.get()).toBe(false)
    expect($inboxItems.get()).toHaveLength(1)
  })
})
