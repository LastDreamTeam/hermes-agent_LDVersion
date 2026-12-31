import { writeKey } from './storage'

// These exact names belonged to the removed Bot plugin sharing transport.
// The native connection store, chat histories and composer outbox are separate.
const pair = 'hermes.plugin.hermes-bots.desktop-share-v1'
const relay = /^hermes\.plugin\.hermes-bots\.desktop-relay-v2:[a-f0-9]{32}$/
const tab = /^hermes:shared-chat:\["[a-f0-9]{32}","[a-f0-9]{64}","[A-Za-z0-9][A-Za-z0-9._-]{0,95}"\]$/

export function retireDesktopSharing() {
  // Tab caches are per-window. Do not set a machine-wide migration flag.
  for (const area of ['localStorage', 'sessionStorage'] as const) {
    try {
      const storage = window[area]
      // Snapshot names before removing any, since Storage may reorder its keys.
      const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
      for (const key of keys) {
        if (key === null) {
          continue
        }
        if (area === 'localStorage' && (key === pair || relay.test(key))) {
          writeKey(key, null)
        } else if (area === 'sessionStorage' && tab.test(key)) {
          storage.removeItem(key)
        }
      }
    } catch {
      // Storage can be unavailable in private tabs. Never block startup.
    }
  }
}
