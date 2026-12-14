// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'

import kanban from '@/plugins/kanban/plugin'

import { discoverBundledPlugins } from './plugins'
import { $pluginDecisions, $pluginRecords, setPluginEnabled } from './plugins-store'
import { registry } from './registry'

vi.mock('./runtime-loader', () => ({ watchRuntimePlugins: vi.fn() }))
vi.mock(import('@/plugins/kanban/api'), async importOriginal => ({
  ...(await importOriginal()),
  bindApi: () => () => undefined
}))

it('opens the bundled board by default and leaves an explicit opt-out in force', async () => {
  const hasBoard = () => registry.getArea('routes').some(item => item.id === 'kanban:page')
  $pluginDecisions.set({ 'hermes-bots': false, radio: false })
  discoverBundledPlugins()
  expect($pluginRecords.get().kanban).toMatchObject({ kind: 'bundled', status: 'loaded' })
  expect(hasBoard()).toBe(true)
  expect($pluginDecisions.get().kanban).toBeUndefined()

  await setPluginEnabled('kanban', false)
  expect(hasBoard()).toBe(false)
  vi.resetModules()
  const { pluginActive } = await import('./plugins-store')
  expect(pluginActive(kanban.id, kanban.defaultEnabled)).toBe(false)
})
