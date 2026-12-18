import { describe, expect, it } from 'vitest'

import type { AutomationBlueprint } from '@/hermes'

import { localizedBlueprint } from './blueprint-copy'
import translations from './blueprints.zh.json'

const { en } = translations['price-watch']
const prefill = {
  name: en.title,
  prompt: en.prompt,
  deliver: 'origin',
  schedule: '0 */6 * * *',
  skills: ['product-price-monitor']
}
const watch: AutomationBlueprint = {
  key: 'price-watch',
  source: 'builtin',
  title: en.title,
  description: en.description,
  category: 'general',
  fields: [],
  tags: [],
  command: '/cron price-watch',
  appUrl: '/cron?blueprint=price-watch',
  prefill
}

describe('Simplified Chinese routine templates', () => {
  it('keeps the gateway schedule, delivery, skills and silent response in a localized draft', () => {
    const localized = localizedBlueprint(watch, 'zh')

    expect(localized.title).toBe('价格与供应监测')
    expect(localized.prefill).toEqual({
      ...prefill,
      name: localized.title,
      prompt: expect.stringContaining('[SILENT]')
    })
    expect(localized.prefill?.prompt).toContain('product-price-monitor')
    expect(localized.prefill?.prompt).toContain('抓取失败')
    expect(watch.prefill?.prompt).toBe(en.prompt)
  })

  it('leaves custom, missing and newer server content intact even under a familiar key', () => {
    const changes: Partial<AutomationBlueprint>[] = [
      { source: 'plugin' },
      { plugin: 'example' },
      { source: undefined },
      { key: 'other' },
      { title: 'My price tracker' },
      { description: 'Monitor prices in euros' },
      { prefill: null },
      { prefill: undefined },
      { prefill: { ...prefill, name: 'Hotel' } },
      { prefill: { ...prefill, prompt: en.prompt + ' Also check the cancellation policy.' } }
    ]
    for (const change of changes) {
      const template = { ...watch, ...change }
      expect(localizedBlueprint(template, 'zh')).toBe(template)
    }
  })

  it.each(['en', 'zh-hant', 'ja'])('leaves the server template intact for %s', locale => {
    expect(localizedBlueprint(watch, locale)).toBe(watch)
  })
})
