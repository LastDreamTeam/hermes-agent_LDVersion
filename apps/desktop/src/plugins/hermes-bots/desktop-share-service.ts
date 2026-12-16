import { host } from '@hermes/plugin-sdk'

import { runDesktopChat } from './desktop-peer-run'
import { acceptClaim, forgetPeerState, peerThread } from './desktop-peer-state'
import { type DesktopPeer, desktopRpc, localRoot } from './desktop-peers'
import { getPluginCtx, isBrowserBotHost } from './shared'
import type { ProfileRoute, RosterRow } from './types'

type Bots = DesktopPeer['bots']
interface Selection {
  gateway: string
  label: string
  name: string
  local: string
  bots: Bots
}
interface Pair extends Selection {
  remote: string
  device: string
  key: string
}

type Status = 'idle' | 'connecting' | 'online' | 'removed' | 'changed' | 'offline' | 'unconfirmed'
const slot = 'desktop-share-v1'
let timer: ReturnType<typeof setInterval> | undefined
let pair: Pair | null = null
let pending = false
let polling = false
let wakeAgain = false
let unsubscribe: (() => void) | undefined
let releaseSocket: (() => void) | undefined
let cards: Bots | undefined
let refreshAt = 0
let refreshing: Pair | undefined
let localCheckedUntil = 0
let state: Status = 'idle'
const listeners = new Set<() => void>()

export function watchSharing(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function sharingStatus() {
  return { state, name: pair?.name, label: pair?.label, bots: pair?.bots, pending }
}

function publish(value: Status) {
  state = value
  if (value === 'idle' || value === 'changed' || value === 'removed' || value === 'offline') {
    releaseSocket?.()
    releaseSocket = undefined
  }
  for (const listener of listeners) {
    listener()
  }
}

export function sharingHost() {
  return (
    typeof window !== 'undefined' &&
    !!window.hermesDesktop &&
    !isBrowserBotHost() &&
    new URLSearchParams(window.location.search).get('win') !== 'secondary'
  )
}

function stored() {
  return getPluginCtx()?.storage?.get<Pair | null>(slot, null) ?? null
}

const route = (gateway: string): ProfileRoute => ({ ...localRoot, connectionId: gateway, mode: 'remote' })

export async function localBots() {
  const res = await host.requestProfile<{ install_id?: string; profiles?: RosterRow[] }>(
    localRoot,
    'profiles.list',
    { include_sessions: false },
    12_000
  )
  if (!res?.install_id || !Array.isArray(res.profiles)) {
    throw new Error('Local profiles unavailable')
  }
  const bots: Bots = res.profiles
    .filter(row => row.name)
    .map(row => ({
      profile: String(row.name),
      title: String(row.ui_meta?.['hermes-bots']?.title || row.display_name || row.name)
    }))
  const avatars = new Set(res.profiles.filter(row => row.has_avatar).map(row => row.name))
  return { local: res.install_id, bots, avatars }
}

export async function gateways() {
  return (await host.connections())
    .filter(row => row.kind === 'remote' && row.id !== 'local' && !row.cloudMachineId)
    .map(row => ({ id: row.id, label: row.label || row.id }))
}

// Check the saved connection and installation before disclosing the device capability.
// A reinstallation or a retargeted connection needs a fresh, explicit enrollment.
async function identify(gateway: string) {
  if (!(await gateways()).some(row => row.id === gateway)) {
    return null
  }
  const result = await desktopRpc(route(gateway), { op: 'identify' })
  if (!result?.install) {
    throw new Error('Gateway unavailable')
  }
  return result
}

export async function enroll(selection: Selection) {
  if (!timer || pending || pair || stored() || !selection.name.trim() || !selection.bots.length) {
    return false
  }
  pending = true
  publish('connecting')
  try {
    const remote = (await identify(selection.gateway))?.install
    const local = await localBots()
    if (
      !timer ||
      !remote ||
      remote === local.local ||
      selection.local !== local.local ||
      selection.bots.some(b => !local.bots.some(row => row.profile === b.profile))
    ) {
      throw new Error('Connection changed')
    }
    const { device, key } = await desktopRpc(route(selection.gateway), {
      op: 'enroll',
      name: selection.name,
      bots: selection.bots
    })
    if (!device || !/^[a-f0-9]{32}$/.test(device) || !key || !timer) {
      throw new Error('Pairing failed')
    }
    const next = { ...selection, remote, device, key }
    getPluginCtx()?.storage.set(slot, next)
    if (stored()?.key !== key) {
      await desktopRpc(route(selection.gateway), { op: 'leave', device, key })
      throw new Error('Cannot persist enrollment')
    }
    pair = next
    void tick()
    return true
  } catch {
    publish('unconfirmed')
    return false
  } finally {
    pending = false
    publish(state)
  }
}

function forget(status: Status) {
  if (pair) {
    forgetPeerState(pair.device)
  }
  pair = null
  localCheckedUntil = 0
  cards = undefined
  refreshAt = 0
  getPluginCtx()?.storage.remove(slot)
  publish(status)
}

export async function unshare() {
  const saved = pair
  if (pending || !saved) {
    return
  }
  pending = true
  forget('idle')
  try {
    if ((await identify(saved.gateway))?.install !== saved.remote) {
      throw new Error('Connection changed')
    }
    await desktopRpc(route(saved.gateway), { op: 'leave', device: saved.device, key: saved.key })
  } catch {
    publish('unconfirmed')
  } finally {
    pending = false
    publish(state)
  }
}

const active = (saved: Pair) => pair === saved && !!timer && stored()?.key === saved.key

// Only the selected names are read. Re-encode the thumbnail so the original
// profile image (including e.g. EXIF) never leaves this installation.
async function thumb(profile: string) {
  const result = await host.requestProfile<{ data?: string; found?: boolean }>(
    localRoot,
    'profiles.get_asset',
    { profile: 'default', name: profile, asset: 'avatar' },
    10_000
  )
  const data = result.data
  if (!result.found || !data || !/^data:image\/(png|jpeg|webp|gif);base64,/.test(data)) {
    return undefined
  }
  const { normalizeAvatarImage } = await import('./avatar-image')
  const image = await normalizeAvatarImage(data, 56)
  return image !== data && image.startsWith('data:image/png;base64,') && image.length <= 32768 ? image : undefined
}

async function refreshCards(saved: Pair, inventory: Awaited<ReturnType<typeof localBots>>) {
  refreshing = saved
  refreshAt = Date.now() + 300_000
  try {
    const next: Bots = []
    for (const { profile } of saved.bots) {
      if (!active(saved)) {
        return
      }
      const bot = inventory.bots.find(b => b.profile === profile)
      if (!bot) {
        return
      }
      const avatar = inventory.avatars.has(profile) ? await thumb(profile).catch(() => undefined) : ''
      next.push({ ...bot, ...(avatar !== undefined ? { avatar } : {}) })
    }
    if (active(saved)) {
      cards = next
    }
  } finally {
    if (refreshing === saved) {
      refreshing = undefined
    }
  }
}

async function dispatch(saved: Pair, claim: Awaited<ReturnType<typeof desktopRpc>>, version?: number) {
  const { request, target, text, thread, fresh } = claim
  if (
    !request ||
    !/^[a-f0-9]{32}$/.test(request) ||
    !target ||
    (thread != null && (typeof thread !== 'string' || !/^[a-f0-9]{32}$/.test(thread))) ||
    (fresh === true && !thread) ||
    !text ||
    typeof text !== 'string' ||
    text.length > 16000 ||
    !saved.bots.some(row => row.profile === target)
  ) {
    return
  }
  const { device, key, gateway } = saved
  const remote = route(gateway)
  const local = await localBots()
  if (!active(saved)) {
    return
  }
  if (local.local !== saved.local || !local.bots.some(row => row.profile === target)) {
    localCheckedUntil = 0
    publish('changed')
    return
  }
  const authorized = async () => active(saved) && (await identify(gateway))?.install === saved.remote && active(saved)
  const check = async () =>
    (await authorized()) && (await desktopRpc(remote, { op: 'status', device, request })).state === 'running'
  let reply: string | undefined
  try {
    if (!acceptClaim(device, request)) {
      return
    }
    reply = await runDesktopChat(
      { ...localRoot, profile: target, targetProfile: target },
      request,
      text,
      () => active(saved),
      check,
      {
        thread: thread ? peerThread(device, target, thread, fresh === true) : undefined,
        progress: async partial => {
          if (version === 2 && (await authorized())) {
            await desktopRpc(remote, { op: 'progress', device, key, request, text: partial })
          }
        }
      }
    )
  } catch {
    // Only the opaque failure crosses the gateway. Details may contain local data.
  }
  // A short gateway outage may lose the final answer or just its ACK. Check
  // the original request before returning that same result, never run again.
  for (let attempt = 0; active(saved); attempt++) {
    try {
      if (!(await (attempt ? check() : authorized())) || !active(saved)) {
        return
      }
      await desktopRpc(remote, {
        op: 'answer',
        device,
        key,
        request,
        ...(reply && Array.from(reply).length <= 65536 ? { text: reply } : { failed: true })
      })
      return
    } catch {
      if (attempt >= 3) {
        throw new Error('无法确认网关是否收到回复。')
      }
      await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)))
    }
  }
}

async function tick() {
  const saved = pair
  if (!saved || polling || !active(saved)) {
    return
  }
  polling = true
  try {
    // Reinstalling Hermes can leave Chromium's old user data behind. Never
    // renew the lease from a different home, even on the same Windows PC.
    let inventory: Awaited<ReturnType<typeof localBots>> | undefined
    if (Date.now() >= localCheckedUntil) {
      inventory = await localBots()
      const { local, bots } = inventory
      if (!active(saved)) {
        return
      }
      if (local !== saved.local || !saved.bots.every(bot => bots.some(row => row.profile === bot.profile))) {
        publish('changed')
        return
      }
      localCheckedUntil = Date.now() + 25_000
    }
    const remote = await identify(saved.gateway)
    if (!active(saved)) {
      return
    }
    if (remote?.install !== saved.remote) {
      publish('changed')
      return
    }
    // Keep the same already-authenticated relay route alive between calls.
    // The four-second lease refresh also recovers a missed push on reconnect.
    releaseSocket ??= host.retainProfileSocket?.(route(saved.gateway))
    if (inventory && remote.version === 2 && Date.now() >= refreshAt && refreshing !== saved) {
      void refreshCards(saved, inventory)
    }
    const metadata = cards
    const result = await desktopRpc(route(saved.gateway), {
      op: 'poll',
      device: saved.device,
      key: saved.key,
      ...(remote.version === 2 ? { version: 2, ...(metadata ? { bots: metadata } : {}) } : {})
    })
    if (!active(saved)) {
      return
    }
    if (result.state === 'removed') {
      forget('removed')
      return
    }
    if (!['ok', 'claimed'].includes(result.state)) {
      throw new Error('Poll rejected')
    }
    if (metadata === cards) {
      cards = undefined
    }
    publish('online')
    if (result.state === 'claimed') {
      void dispatch(saved, result, remote.version).catch(() => {
        if (active(saved)) {
          publish('unconfirmed')
        }
      })
    }
  } catch {
    if (active(saved)) {
      publish('offline')
    }
  } finally {
    polling = false
    if (wakeAgain) {
      wakeAgain = false
      void tick()
    }
  }
}

export function startDesktopSharing() {
  if (timer || !sharingHost()) {
    return
  }
  pair = stored()
  unsubscribe = host.onEvent?.('desktop.chat.pending', event => {
    if (!pair || (event.connectionId && event.connectionId !== pair.gateway)) {
      return
    }
    if (polling) {
      wakeAgain = true
    } else {
      void tick()
    }
  })
  timer = setInterval(() => {
    void tick()
  }, 4000)
  publish(pair ? 'connecting' : 'idle')
  void tick()
}

export function stopDesktopSharing() {
  unsubscribe?.()
  unsubscribe = undefined
  cards = undefined
  refreshAt = 0
  wakeAgain = false
  clearInterval(timer)
  timer = undefined
  pair = null
  localCheckedUntil = 0
  publish('idle')
}
