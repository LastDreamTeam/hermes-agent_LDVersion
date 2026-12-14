import { describe, expect, it } from 'vitest'

import { buildCommitChangelog } from './commit-changelog'
import { ldChineseChanges } from './ld-update-zh'

describe('changelog display copy', () => {
  it('overrides labels without changing grouping, ordering or authored subjects', () => {
    const commits = ['feat: A', 'fix: B', 'perf: C', 'refactor: D', 'misc: E'].map(summary => ({ summary }))
    const labels = { new: '新增', fixed: '修复', faster: '更快', improved: '改进', other: '其他改进' }
    const defaults = buildCommitChangelog(commits, { maxGroups: 5 })
    const localized = buildCommitChangelog(commits, { maxGroups: 5, labels })
    expect(localized).toEqual(defaults.map(group => ({ ...group, label: labels[group.id] })))
    const partial = buildCommitChangelog(commits, { maxGroups: 5, labels: { new: labels.new } })
    expect(partial).toEqual(defaults.map(group => ({ ...group, label: group.id === 'new' ? labels.new : group.label })))
  })

  it('uses caller fallback copy only when no user-facing commits remain', () => {
    const fallback = { label: '本次更新', item: '改进与修复' }

    for (const commits of [undefined, [], [{ summary: 'chore: internal' }]]) {
      expect(buildCommitChangelog(commits, { fallback })).toEqual([
        { id: 'other', label: fallback.label, items: [fallback.item] }
      ])
    }

    expect(buildCommitChangelog([{ summary: 'fix: real change' }], { fallback })[0].items).toEqual(['Real change'])
  })
})

describe('LD Chinese update summaries', () => {
  it('respects the language, branch and visibility of the actual change', () => {
    const rows = [{ summary: 'fix(chat): 保留草稿（#38）' }, { summary: 'test: internal' }]
    const translated = ldChineseChanges('zh', 'main_ld', rows)
    expect(buildCommitChangelog(translated ?? [])[0].items).toEqual(['保留草稿（#38）'])
    expect(ldChineseChanges('en', 'main_ld', rows)).toBeNull()
    expect(ldChineseChanges('zh', 'main', rows)).toBeNull()
    expect(ldChineseChanges('zh', undefined, rows)).toBeNull()
    expect(ldChineseChanges('zh', 'main_ld', [{ summary: 'test: 中文测试' }])).toBeNull()
    expect(ldChineseChanges('zh', 'main_ld', [{ summary: 'fix: unrelated change (#38)' }])).toBeNull()
  })

  it('keeps original headers and unrelated changes intact when translating a partial update', () => {
    const rows = [
      { summary: 'fix(onboarding): keep the saved profile model when authorizing OAuth (#7)' },
      { summary: 'perf: unrecognized title' }
    ]
    const translated = ldChineseChanges('zh', 'main_ld', rows)
    const groups = buildCommitChangelog(translated ?? [])
    expect(groups.map(group => group.id)).toEqual(['fixed', 'faster'])
    expect(groups[0].items).toEqual(['重新授权 OAuth 时保留当前智能体的默认模型（#7）'])
    expect(groups[1].items).toEqual(['Unrecognized title'])
    expect(rows[0].summary).toContain('keep the saved profile')
  })
})
