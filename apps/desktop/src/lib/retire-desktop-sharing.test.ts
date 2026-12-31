// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'

import { retireDesktopSharing } from './retire-desktop-sharing'

const device = 'a'.repeat(32)
const scope = 'b'.repeat(64)
const pair = 'hermes.plugin.hermes-bots.desktop-share-v1'
const relay = 'hermes.plugin.hermes-bots.desktop-relay-v2:' + device
const tab = 'hermes:shared-chat:' + JSON.stringify([device, scope, 'bot-1'])

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  sessionStorage.clear()
})

it('retires only the old Bot plugin pair, relay leases and tab caches', () => {
  const localKeep = [tab, pair + '1', relay + '0', 'desktop-share-v1', 'hermes:connections', 'hermes:session']
  const tabKeep = [pair, relay, tab + 'x', tab.replace(scope, 'invalid'), 'hermes:shared-chat:unrelated']

  for (const key of [pair, relay, relay.replace(device, '5'.repeat(32)), ...localKeep]) {
    localStorage.setItem(key, 'original')
  }
  for (const key of [tab, ...tabKeep]) {
    sessionStorage.setItem(key, 'original')
  }

  retireDesktopSharing()
  retireDesktopSharing()
  expect(localStorage.length).toBe(localKeep.length)
  expect(sessionStorage.length).toBe(tabKeep.length)
  for (const key of localKeep) {
    expect(localStorage.getItem(key)).toBe('original')
  }
  for (const key of tabKeep) {
    expect(sessionStorage.getItem(key)).toBe('original')
  }
})

it('keeps the UI bootable and still retires the tab cache when local storage is blocked', () => {
  sessionStorage.setItem(tab, 'cache')
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new Error('Storage denied')
  })
  retireDesktopSharing()
  expect(sessionStorage.getItem(tab)).toBeNull()
})
