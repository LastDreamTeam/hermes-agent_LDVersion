import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { atom, type WritableAtom } from 'nanostores'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'

import { I18nProvider } from '@/i18n'
import type * as Connections from '@/store/connections'
import { $activeConnectionId } from '@/store/connections'
import * as Gateway from '@/store/gateway'
import { $inboxUnreadCount, _resetInboxForTests } from '@/store/inbox'
import { $portalAgentPhotos } from '@/store/portal-agent-avatar'
import { $profilesByConnection } from '@/store/profile'
import { $sessionResumeRequest } from '@/store/session'
import { providePortalPresentation } from '@/store/shell-presentation'
import { $shellChoice } from '@/store/shell-variant'
import type { ProfileInfo } from '@/types/hermes'

import { CRON_ROUTE } from '../routes'

import { InboxView } from './index'

// The gateway answers `inbox.list` with nothing filed by default; individual tests may override.
vi.mock('@/store/gateway', async importActual => ({
  ...(await importActual<typeof Gateway>()),
  requestGatewayForAgent: vi.fn(async () => ({ items: [], unread_count: 0 }))
}))

vi.mock('@/store/connections', async importActual => ({
  ...(await importActual<typeof Connections>()),
  $activeConnectionId: atom('local')
}))

const connection = $activeConnectionId as WritableAtom<null | string>

afterEach(() => {
  cleanup()
  connection.set('local')
  $portalAgentPhotos.set({})
  providePortalPresentation(atom(false))
  $shellChoice.set(null)
  $profilesByConnection.set(new Map())
  _resetInboxForTests()
  vi.mocked(Gateway.requestGatewayForAgent).mockReset()
  vi.mocked(Gateway.requestGatewayForAgent).mockResolvedValue({ items: [], unread_count: 0 })
})

it.each([true, false])(
  'filters the connection inbox and resumes a secondary run with its owner (redesign=%s)',
  async redesign => {
    HTMLElement.prototype.scrollIntoView ??= () => undefined
    HTMLElement.prototype.hasPointerCapture ??= () => false
    $profilesByConnection.set(
      new Map([
        [
          'local',
          [
            { name: 'default', display_name: 'Primary' },
            { name: 'work', display_name: 'Reports' }
          ] as ProfileInfo[]
        ]
      ])
    )
    const row = (id: string) => ({
      items: [{ session_id: id, delivered_at: 1_800_000_000, job_name: id, unread: true, running: false }],
      unread_count: 1
    })
    vi.mocked(Gateway.requestGatewayForAgent).mockResolvedValueOnce(row('task-A')).mockResolvedValueOnce(row('task-B'))
    await renderInbox(redesign)
    expect(screen.getByText('task-A')).toBeTruthy()
    expect(screen.getByText('task-B')).toBeTruthy()
    expect($inboxUnreadCount.get()).toBe(2)
    const filter = screen.getByRole('combobox', { name: 'All agents' })
    fireEvent.keyDown(filter, { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: /Reports/ }))
    expect(screen.queryByText('task-A')).toBeNull()
    expect($inboxUnreadCount.get()).toBe(2)
    fireEvent.click(screen.getByText('task-B'))
    expect($sessionResumeRequest.get()).toMatchObject({
      sessionId: 'task-B',
      ownerRoute: { connectionId: 'local', profile: 'work' }
    })
    expect(Gateway.requestGatewayForAgent).toHaveBeenLastCalledWith('local', 'work', 'inbox.read', {
      session_id: 'task-B',
      read: true
    })
    expect($inboxUnreadCount.get()).toBe(1)
  }
)

it.each([true, false])(
  'distinguishes same-name agents and resets the picker and photos on connection change (redesign=%s)',
  async redesign => {
    HTMLElement.prototype.scrollIntoView ??= () => undefined
    HTMLElement.prototype.hasPointerCapture ??= () => false
    const roster = [
      { name: 'default', display_name: 'Reports' },
      { name: 'work', display_name: 'Reports' }
    ] as ProfileInfo[]
    $profilesByConnection.set(
      new Map([
        ['local', roster],
        ['remote', roster]
      ])
    )
    const photos = {
      default: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
      work: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAAC',
      'remote:work': 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAMAAAAD'
    }
    $portalAgentPhotos.set(photos)
    // Both profiles and both machines may legitimately report the same run ID.
    vi.mocked(Gateway.requestGatewayForAgent).mockImplementation(async (source, profile) => {
      const unread = source === 'local' || profile === 'work'
      return {
        items: [
          { session_id: 'same', delivered_at: 1_800_000_000, job_name: `${source}-${profile}`, unread, running: false }
        ],
        unread_count: Number(unread)
      }
    })
    const picker = () => screen.getByRole('combobox', { name: 'All agents' })
    const photo = (title: string) =>
      screen.getByText(title).closest('li')?.querySelector('[data-slot="agent-orb"] img')?.getAttribute('src')

    await renderInbox(redesign)
    expect(picker().textContent).toContain('All agents · 2 unread')
    expect(photo('local-default')).toBe(photos.default)
    expect(photo('local-work')).toBe(photos.work)
    fireEvent.keyDown(picker(), { key: 'ArrowDown' })
    expect(await screen.findByRole('option', { name: 'Reports (default) · 1 unread' })).toBeTruthy()
    fireEvent.click(screen.getByRole('option', { name: 'Reports (work) · 1 unread' }))
    expect(picker().textContent).toContain('Reports (work) · 1 unread')
    expect(screen.queryByText('local-default')).toBeNull()
    expect(photo('local-work')).toBe(photos.work)

    await act(async () => {
      connection.set('remote')
    })
    expect(picker().textContent).toContain('All agents · 1 unread')
    expect(screen.queryByText('local-work')).toBeNull()
    expect(screen.getByText('remote-default')).toBeTruthy()
    expect(photo('remote-default')).toBeUndefined()
    expect(photo('remote-work')).toBe(photos['remote:work'])
  }
)

function Where() {
  return <output aria-label="path">{useLocation().pathname}</output>
}

it('keeps the last row of a full agent window reachable and counts all unread rows before paging', async () => {
  const items = Array.from({ length: 200 }, (_, i) => ({
    session_id: `run-${i}`,
    job_name: `task-${i}`,
    unread: true,
    delivered_at: 1_800_000_000 - i
  }))
  vi.mocked(Gateway.requestGatewayForAgent).mockResolvedValueOnce({ items, unread_count: 200 })
  await renderInbox(true)
  expect($inboxUnreadCount.get()).toBe(200)
  expect(screen.queryByText('task-199')).toBeNull()
  for (let i = 0; i < 3; i++) {
    fireEvent.click(screen.getByText('Load more'))
  }
  expect(screen.getByText('task-199')).toBeTruthy()
  expect(screen.queryByText('Load more')).toBeNull()
})

it('shows Retry instead of empty results when the gateway does not support Inbox', async () => {
  vi.mocked(Gateway.requestGatewayForAgent).mockRejectedValueOnce(
    Object.assign(new Error('unknown method'), { code: -32601 })
  )
  await renderInbox(true)
  expect(screen.queryByText('No results yet')).toBeNull()
  fireEvent.click(screen.getByText('Retry'))
  expect(await screen.findByText('No results yet')).toBeTruthy()
})

async function renderInbox(redesign: boolean) {
  // The shell leaf drives wording; $shellChoice drives which page (and DOM) the component renders.
  providePortalPresentation(atom(redesign))
  $shellChoice.set(redesign)
  render(
    <MemoryRouter initialEntries={['/inbox']}>
      <I18nProvider configClient={null} initialLocale="en">
        <InboxView />
        <Where />
      </I18nProvider>
    </MemoryRouter>
  )
  await act(async () => {})
}

it('says which routine results land here and where to check the rest', async () => {
  await renderInbox(true)

  expect(screen.getByRole('heading', { level: 1, name: 'Inbox' })).toBeTruthy()
  expect(screen.getByText('No results yet')).toBeTruthy()
  expect(
    screen.getByText(
      "This Inbox shows results that this agent's routines send here. Check a routine's delivery settings and recent runs in Routines."
    )
  ).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Routines' }))
  expect(screen.getByLabelText('path').textContent).toBe(CRON_ROUTE)
})

it('gives the classic shell the same correction in its own words', async () => {
  await renderInbox(false)

  expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
  expect(
    screen.getByText(
      "This Inbox shows results that this profile's scheduled jobs send here. Check a job's delivery settings and recent runs in Scheduled jobs."
    )
  ).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Scheduled jobs' })).toBeTruthy()
})

it('renders each inbox item on the shared card surface with unread status and preview', async () => {
  vi.mocked(Gateway.requestGatewayForAgent).mockResolvedValueOnce({
    items: [
      {
        delivered_at: 1_800_000_000,
        job_id: 'job-1',
        job_name: 'Morning Release Watch',
        preview: 'Checked release assets and open PRs.',
        running: false,
        session_id: 'run-1',
        unread: true
      },
      {
        delivered_at: 1_799_990_000,
        job_id: 'job-2',
        job_name: 'Nightly CI Digest',
        preview: 'Desktop and gateway suites passed.',
        running: true,
        session_id: 'run-2',
        unread: false
      }
    ],
    unread_count: 1
  })

  await renderInbox(true)

  const rows = screen.getAllByRole('button').filter(el => el.getAttribute('data-slot') === 'row-button')
  expect(rows).toHaveLength(2)
  for (const row of rows) {
    expect(row.className).toContain('bg-(--ui-bg-card)')
    expect(row.className).toContain('rounded-(--portal-radius-settings-card,var(--radius-xl))')
  }

  expect(screen.getByRole('status', { name: 'Unread' })).toBeTruthy()
  expect(screen.getByText('Morning Release Watch')).toBeTruthy()
  expect(screen.getByText('Checked release assets and open PRs.')).toBeTruthy()
  expect(screen.getByText('Running')).toBeTruthy()
})
