import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { atom } from 'nanostores'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AutomationBlueprint, CronJob } from '@/hermes'
import { I18nProvider, TRANSLATIONS, useI18n } from '@/i18n'
import { $shellChoice } from '@/store/shell-variant'

import translations from './blueprints.zh.json'

const hermes = vi.hoisted(() => ({
  getAutomationBlueprints: vi.fn(),
  getCronJobs: vi.fn(),
  instantiateAutomationBlueprint: vi.fn()
}))

vi.mock('@/hermes', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getAutomationBlueprints: hermes.getAutomationBlueprints,
  getCronDeliveryTargets: vi.fn(async () => ({ targets: [] })),
  getCronJobs: hermes.getCronJobs,
  instantiateAutomationBlueprint: hermes.instantiateAutomationBlueprint
}))

// The view writes jobs into a named profile; pin the scope instead of booting the gateway store.
vi.mock('@/store/profile', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  $profileScope: atom('work')
}))

const { CronView } = await import('./index')

const pluginBlueprint: AutomationBlueprint = {
  appUrl: 'hermes://blueprint/teamtools%3Astandup',
  category: 'work',
  command: '/blueprint teamtools:standup',
  description: 'Weekday summary of what changed in a repo.',
  fields: [
    {
      default: '09:15',
      help: '',
      label: 'What time?',
      name: 'time',
      optional: false,
      options: [],
      strict: true,
      type: 'time'
    }
  ],
  key: 'teamtools:standup',
  plugin: 'teamtools',
  source: 'plugin',
  tags: ['work'],
  title: 'Team standup digest'
}

const builtinBlueprint: AutomationBlueprint = {
  ...pluginBlueprint,
  appUrl: 'hermes://blueprint/morning-brief',
  command: '/blueprint morning-brief',
  key: 'morning-brief',
  plugin: null,
  source: 'builtin',
  title: 'Morning briefing'
}

function renderView(locale = 'en') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let i18n: ReturnType<typeof useI18n>

  function Controls() {
    i18n = useI18n()

    return null
  }

  render(
    <I18nProvider configClient={null} initialLocale={locale}>
      <QueryClientProvider client={client}>
        <Controls />
        <CronView onClose={() => {}} />
      </QueryClientProvider>
    </I18nProvider>
  )

  return () => act(() => i18n.setLocale('en'))
}

beforeEach(() => {
  // Classic's Scheduled jobs page lists the blueprints; the redesign offers them in New routine
  // (src/app/routines/routines.test.tsx).
  $shellChoice.set(false)
  hermes.getCronJobs.mockResolvedValue([])
  hermes.getAutomationBlueprints.mockResolvedValue({ blueprints: [builtinBlueprint, pluginBlueprint] })
  hermes.instantiateAutomationBlueprint.mockResolvedValue({
    id: 'job-1',
    name: 'Team standup digest',
    prompt: 'Summarize yesterday',
    schedule: { kind: 'cron', expr: '15 9 * * 1-5' }
  } as unknown as CronJob)
})

afterEach(() => {
  $shellChoice.set(null)
  cleanup()
  vi.clearAllMocks()
})

describe('plugin-registered automation blueprints', () => {
  it('searches both titles and preserves edited slots and raw enum values when switching languages', async () => {
    const { en, zh } = translations['news-digest']
    const digest: AutomationBlueprint = {
      ...builtinBlueprint,
      key: 'news-digest',
      title: en.title,
      description: en.description,
      prefill: { name: en.title, prompt: en.prompt, schedule: '0 18 * * 1-5', deliver: 'origin' },
      fields: [
        {
          name: 'topic',
          type: 'text',
          label: 'What topic?',
          help: 'a subject, product, person, or search phrase',
          default: 'AI and technology',
          optional: false,
          options: []
        },
        {
          name: 'recurrence',
          type: 'weekdays',
          label: 'Repeat on',
          help: '',
          default: 'weekdays',
          optional: false,
          options: ['weekdays', 'weekends']
        }
      ]
    }
    hermes.getAutomationBlueprints.mockResolvedValue({ blueprints: [digest, pluginBlueprint] })
    const switchToEnglish = renderView('zh')
    await screen.findByText(zh.title)
    const search = screen.getByLabelText(TRANSLATIONS.zh.cron.search)

    for (const value of [zh.title, en.title, zh.description, en.description]) {
      fireEvent.change(search, { target: { value } })
      expect(screen.getByText(zh.title)).toBeTruthy()
      expect(screen.queryByText(pluginBlueprint.title)).toBeNull()
    }

    fireEvent.click(screen.getByText(zh.title))
    expect(await screen.findByText(zh.description)).toBeTruthy()
    expect(screen.getByLabelText('重复周期').textContent).toContain('周一至周五')
    const topic = screen.getByLabelText('关注主题')
    expect(topic.getAttribute('placeholder')).toBe('主题、产品、人物或搜索词')
    fireEvent.change(topic, { target: { value: '天文' } })
    await switchToEnglish()
    expect(screen.getByLabelText('What topic?')).toBe(screen.getByDisplayValue('天文'))
    fireEvent.click(screen.getByRole('button', { name: 'Schedule it' }))
    await waitFor(() =>
      expect(hermes.instantiateAutomationBlueprint).toHaveBeenCalledWith(
        { blueprint: 'news-digest', values: { topic: '天文', recurrence: 'weekdays' } },
        'work'
      )
    )
  })

  it('leaves plugin titles, descriptions and field labels alone in Chinese', async () => {
    renderView('zh')
    fireEvent.click(await screen.findByText(pluginBlueprint.title))
    expect(await screen.findByText(pluginBlueprint.description)).toBeTruthy()
    expect(screen.getByLabelText('What time?')).toBeTruthy()
  })

  it('lists the plugin blueprint with its plugin label and instantiates it into the scoped profile', async () => {
    renderView()

    const title = await screen.findByText('Team standup digest')
    // Each blueprint is a list row that names its plugin.
    expect(screen.getByText('teamtools')).toBeTruthy()
    // The catalog is per profile (plugins load per profile): fetched for the job's target profile.
    expect(hermes.getAutomationBlueprints).toHaveBeenCalledWith('work')

    fireEvent.click(title)
    // The dialog's "Start from" select names the plugin next to the title.
    expect(await screen.findByText('· teamtools')).toBeTruthy()

    // The Scheduled jobs page's blueprint dialog keeps main's verb.
    expect(screen.queryByRole('button', { name: TRANSLATIONS.en.cron.createAction })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Schedule it' }))

    await waitFor(() =>
      expect(hermes.instantiateAutomationBlueprint).toHaveBeenCalledWith(
        { blueprint: 'teamtools:standup', values: { time: '09:15' } },
        'work'
      )
    )
  })
})
