import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type * as KanbanApi from './api'
import { Avatar, kanbanProfileLabel } from './ui'

vi.mock('./api', async importOriginal => ({
  ...(await importOriginal<typeof KanbanApi>()),
  fetchProfiles: vi.fn(async () => ({
    profiles: [
      {
        description: 'Lead coordinator',
        description_auto: false,
        display_name: 'Alpha Bot',
        is_default: true,
        name: 'default'
      },
      {
        description: 'Ops specialist',
        description_auto: false,
        display_name: '',
        is_default: false,
        name: 'ops'
      }
    ]
  }))
}))

afterEach(() => {
  cleanup()
})

describe('kanban profile display names and avatars', () => {
  it('resolves display_name when present and falls back to raw slug otherwise', () => {
    const profiles = [
      { description: '', description_auto: false, display_name: 'Alpha Bot', is_default: true, name: 'default' },
      { description: '', description_auto: false, display_name: '', is_default: false, name: 'ops' }
    ]

    expect(kanbanProfileLabel('default', profiles)).toBe('Alpha Bot')
    expect(kanbanProfileLabel('ops', profiles)).toBe('ops')
    expect(kanbanProfileLabel('legacy_slug', profiles)).toBe('legacy_slug')
  })

  it('renders AgentOrb for installed profiles and initials fallback for unknown slugs', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={client}>
        <Avatar name="default" size="1rem" />
        <Avatar name="legacy_slug" size="1rem" />
      </QueryClientProvider>
    )

    const knownWrapper = await screen.findByTitle('Alpha Bot (default)')

    expect(knownWrapper.querySelector('[data-slot="agent-orb"]')).not.toBeNull()
    expect(screen.getByTitle('legacy_slug').textContent).toBe('LS')
    expect(container.querySelectorAll('[data-slot="agent-orb"]')).toHaveLength(1)
  })
})
