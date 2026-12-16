import { host } from '@hermes/plugin-sdk'
import type * as Sdk from '@hermes/plugin-sdk'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { updateChannels } from './desktop-chat-store'
import { dismissMissingDesktops } from './desktop-chat-workspace'
import type * as Peers from './desktop-peers'
import type { DesktopPeer } from './desktop-peers'
import { DesktopPeersView } from './desktop-peers-view'
import type * as Shared from './shared'

const api = vi.hoisted(() => ({
  listDesktops: vi.fn<() => Promise<DesktopPeer[]>>(),
  removeDesktop: vi.fn<(id: string) => Promise<void>>(),
  sendDesktopMessage: vi.fn<(id: string, profile: string, text: string) => Promise<string>>()
}))
const mode = vi.hoisted(() => ({ browser: true, locale: 'en' }))

vi.mock('./desktop-peers', async original => ({ ...(await original<typeof Peers>()), ...api }))
vi.mock('./desktop-sharing', () => ({ DesktopSharing: () => <span>Native sharing</span> }))
vi.mock('./shared', async original => ({
  ...(await original<typeof Shared>()),
  isBrowserBotHost: () => mode.browser,
  isRelayedBrowserSecondaryWindow: () => false
}))
vi.mock('@hermes/plugin-sdk', async importOriginal => {
  const sdk = await importOriginal<typeof Sdk>()
  return { ...sdk, useI18n: () => ({ ...sdk.useI18n(), locale: mode.locale }) }
})

const station: DesktopPeer = {
  id: 'machine-111111',
  name: 'Studio',
  online: true,
  lastSeen: 1_797_800_000,
  bots: [{ profile: 'art', title: 'Artist' }]
}
const other = { ...station, id: 'machine-222222' }
const button = (name: RegExp | string) => screen.getByRole('button', { name })
const input = () => screen.getByRole('textbox') as HTMLTextAreaElement
const draft = (value: string) => fireEvent.change(input(), { target: { value } })

async function expand() {
  render(<DesktopPeersView />)
  await screen.findAllByRole('button', { name: /^Artist · Studio/ })
}

beforeEach(() => {
  let main: ReturnType<typeof render> | undefined
  const tabs = new Map<string, () => void>()
  vi.spyOn(host, 'openWorkspace').mockImplementation((key, options) => {
    const show = () => {
      const Content = options.render
      const content = <Content key={key} />
      if (main) {
        main.rerender(content)
      } else {
        main = render(content)
      }
    }
    tabs.set('plugin-workspace:' + key, show)
    show()
    return () => {
      tabs.delete('plugin-workspace:' + key)
      options.onClose?.()
    }
  })
  vi.spyOn(host, 'revealPane').mockImplementation(id => tabs.get(id)?.())
  mode.browser = true
  mode.locale = 'en'
  api.listDesktops.mockResolvedValue([station])
})

afterEach(() => {
  cleanup()
  updateChannels([])
  dismissMissingDesktops()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.resetAllMocks()
})

it('mounts only the sharing control on a native desktop and hides unsupported gateways in the browser', async () => {
  mode.browser = false
  const native = render(<DesktopPeersView />)
  expect(screen.getByText('Native sharing')).toBeTruthy()
  expect(api.listDesktops).not.toHaveBeenCalled()
  native.unmount()

  mode.browser = true
  vi.useFakeTimers()
  api.listDesktops.mockRejectedValue(new Error('Method not found'))
  await act(async () => {
    render(<DesktopPeersView />)
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(90_000)
  })
  expect(api.listDesktops).toHaveBeenCalledOnce()
  expect(screen.queryByRole('region')).toBeNull()
})

it('mounts in the actual portal agent list once Bot Mode has loaded, even without other gateway rows', async () => {
  const { PortalAgentGroups } = await import('@/app/chat/sidebar/portal/portal-agent-groups')
  const { $pluginRecords } = await import('@/contrib/plugins-store')
  const records = $pluginRecords.get()
  try {
    $pluginRecords.set({})
    render(
      <PortalAgentGroups
        agents={{ agents: [], owner: null, sessionsByAgent: new Map() }}
        allSessions={[]}
        expanded={{}}
        newAgent={[]}
        onNewAgent={vi.fn()}
        onOpenAgent={vi.fn()}
        onResumeSession={vi.fn()}
        onToggle={vi.fn()}
        pending={null}
        query=""
        renderSessions={() => null}
        scrollRef={{ current: null }}
      />
    )
    expect(api.listDesktops).not.toHaveBeenCalled()
    act(() => {
      $pluginRecords.set({ 'hermes-bots': { id: 'hermes-bots', kind: 'bundled', name: 'Bot Mode', status: 'loaded' } })
    })
    expect(await screen.findByRole('button', { name: /Artist · Studio/ })).toBeTruthy()
    expect(api.listDesktops).toHaveBeenCalledOnce()
  } finally {
    cleanup()
    $pluginRecords.set(records)
  }
})

it('shows last seen in Chinese, suspends sending when disconnected and recovers on the next poll', async () => {
  vi.useFakeTimers()
  mode.locale = 'zh-CN'
  api.listDesktops.mockResolvedValueOnce([{ ...station, online: false }])
  let view: ReturnType<typeof render>
  await act(async () => {
    view = render(<DesktopPeersView />)
  })
  fireEvent.click(button('Studio · 离线'))
  expect(screen.getByRole('button', { name: 'Studio · 离线' })).toBeTruthy()
  expect(screen.getByText(/上次在线/).textContent).toContain('2026')
  fireEvent.click(button('Studio · 离线'))
  fireEvent.click(button('Artist · Studio'))
  draft('你好')
  fireEvent.keyDown(input(), { key: 'Enter' })
  expect(api.sendDesktopMessage).not.toHaveBeenCalled()
  expect(button('发送').hasAttribute('disabled')).toBe(true)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000)
  })
  expect(button('发送').hasAttribute('disabled')).toBe(false)
  api.listDesktops.mockRejectedValueOnce(new Error('connection lost'))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000)
  })
  expect(button('发送').hasAttribute('disabled')).toBe(true)
  expect(input().value).toBe('你好')
  view!.unmount()
  await vi.advanceTimersByTimeAsync(15_000)
  expect(api.listDesktops).toHaveBeenCalledTimes(3)
})

it('guards IME and Shift+Enter, routes a single turn to the selected desktop and isolates late replies', async () => {
  api.listDesktops.mockResolvedValue([station, other])
  let reply!: (value: string) => void
  api.sendDesktopMessage.mockReturnValue(
    new Promise(resolve => {
      reply = resolve
    })
  )
  await expand()
  fireEvent.click(button('Artist · Studio · 222222'))
  draft('first\nsecond')
  fireEvent.compositionStart(input())
  fireEvent.keyDown(input(), { key: 'Enter' })
  fireEvent.compositionEnd(input())
  fireEvent.keyDown(input(), { key: 'Enter', isComposing: true })
  fireEvent.keyDown(input(), { key: 'Enter', keyCode: 229 })
  expect(fireEvent.keyDown(input(), { key: 'Enter', shiftKey: true })).toBe(true)
  expect(api.sendDesktopMessage).not.toHaveBeenCalled()

  fireEvent.keyDown(input(), { key: 'Enter' })
  fireEvent.keyDown(input(), { key: 'Enter' })
  expect(api.sendDesktopMessage).toHaveBeenCalledOnce()
  expect(api.sendDesktopMessage).toHaveBeenCalledWith(
    other.id,
    'art',
    'first\nsecond',
    expect.objectContaining({ resume: false })
  )
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

  fireEvent.click(button('Artist · Studio · 111111'))
  expect(input().value).toBe('')
  draft('private')
  await act(async () => {
    reply('Only for station 2')
  })
  expect(input().value).toBe('private')
  expect(screen.queryByText('Only for station 2')).toBeNull()
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(button('Artist · Studio · 222222'))
  expect(screen.getByText('Only for station 2')).toBeTruthy()
  expect(input().value).toBe('')
})

it('keeps the draft after ambiguous delivery and requires a check before another send', async () => {
  api.sendDesktopMessage.mockRejectedValueOnce(new Error('Delivery uncertain'))
  await expand()
  fireEvent.click(button('Artist · Studio'))
  draft('test')
  fireEvent.click(button('Send'))
  expect((await screen.findByRole('alert')).textContent).toContain('Delivery uncertain')
  expect(input().value).toBe('test')
  fireEvent.keyDown(input(), { key: 'Enter' })
  expect(api.sendDesktopMessage).toHaveBeenCalledOnce()
  fireEvent.click(button('I checked the desktop'))
  expect(button('Send').hasAttribute('disabled')).toBe(false)
})

it('keeps rejected messages editable without demanding that a known refusal be investigated', async () => {
  api.sendDesktopMessage.mockRejectedValueOnce(Object.assign(new Error('Not delivered'), { needsCheck: false }))
  await expand()
  fireEvent.click(button('Artist · Studio'))
  draft('x'.repeat(8001))
  expect(button('Send').hasAttribute('disabled')).toBe(true)
  draft('test')
  fireEvent.click(button('Send'))
  expect((await screen.findByRole('alert')).textContent).toContain('Not delivered')
  expect(input().value).toBe('test')
  expect(button('Send').hasAttribute('disabled')).toBe(false)
})

it('confirms removal of the precise desktop and describes reauthorization', async () => {
  api.listDesktops.mockResolvedValue([station, other])
  api.removeDesktop.mockResolvedValue(undefined)
  await expand()
  fireEvent.click(button('Studio · 222222 · Online'))
  fireEvent.click(button('Remove desktop · Studio · 222222'))
  expect(screen.getByText(/authorizing it again/)).toBeTruthy()
  expect(api.removeDesktop).not.toHaveBeenCalled()
  fireEvent.click(button('Cancel'))
  expect(api.removeDesktop).not.toHaveBeenCalled()
  fireEvent.click(button('Studio · 222222 · Online'))
  fireEvent.click(button('Remove desktop · Studio · 222222'))
  fireEvent.click(button('Remove'))
  await waitFor(() => expect(api.removeDesktop).toHaveBeenCalledWith(other.id))
  expect(await screen.findByRole('button', { name: 'Artist · Studio' })).toBeTruthy()
})

it('does not resurrect a removed desktop from a poll issued before removal', async () => {
  vi.useFakeTimers()
  let finish!: (rows: DesktopPeer[]) => void
  api.listDesktops.mockResolvedValueOnce([station]).mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve
    })
  )
  api.removeDesktop.mockResolvedValue(undefined)
  await act(async () => {
    render(<DesktopPeersView />)
  })
  fireEvent.click(button('Studio · Online'))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000)
  })
  fireEvent.click(button('Remove desktop · Studio'))
  await act(async () => {
    fireEvent.click(button('Remove'))
  })
  await act(async () => {
    finish([station])
  })
  expect(screen.queryByRole('region')).toBeNull()
})

it('keeps the canonical chat, a fresh side chat and its subsequent turns distinct without a modal', async () => {
  api.listDesktops.mockResolvedValue([{ ...station, version: 2 }])
  api.sendDesktopMessage.mockResolvedValue('Answer')
  await expand()
  fireEvent.click(button('New chat · Artist · Studio'))
  expect(screen.queryByRole('dialog')).toBeNull()
  draft('new thread')
  fireEvent.click(button('Send'))
  await screen.findByText('Answer')
  const thread = expect.stringMatching(/^[a-f0-9]{32}$/)
  expect(api.sendDesktopMessage).toHaveBeenLastCalledWith(
    station.id,
    'art',
    'new thread',
    expect.objectContaining({ thread, fresh: true })
  )
  fireEvent.click(button('Artist · Studio'))
  expect(screen.queryByText('Answer')).toBeNull()
  fireEvent.click(button('new thread'))
  expect(screen.getByText('Answer')).toBeTruthy()
  draft('and again')
  fireEvent.click(button('Send'))
  await waitFor(() => expect(screen.getAllByText('Answer')).toHaveLength(2))
  const sent = api.sendDesktopMessage.mock.calls as unknown as [
    string,
    string,
    string,
    { thread: string; fresh: boolean }
  ][]
  expect(sent[1][3]).toEqual(expect.objectContaining({ thread: sent[0][3].thread, fresh: false }))
})
