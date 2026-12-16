import { host } from '@hermes/plugin-sdk'

import { runDesktopChat } from './desktop-peer-run'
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
  return { local: res.install_id, bots }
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
  return result.install
}

export async function enroll(selection: Selection) {
  if (!timer || pending || pair || stored() || !selection.name.trim() || !selection.bots.length) {
    return false
  }
  pending = true
  publish('connecting')
  try {
    const remote = await identify(selection.gateway)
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
    if (!device || !key || !timer) {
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
  pair = null
  localCheckedUntil = 0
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
    if ((await identify(saved.gateway)) !== saved.remote) {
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

async function dispatch(saved: Pair, claim: Awaited<ReturnType<typeof desktopRpc>>) {
  const { request, target, text } = claim
  if (
    !request ||
    !/^[a-f0-9]{32}$/.test(request) ||
    !target ||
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
  const check = async () =>
    active(saved) &&
    (await identify(gateway)) === saved.remote &&
    (await desktopRpc(remote, { op: 'status', device, request })).state === 'running'
  const reply = await runDesktopChat(
    { ...localRoot, profile: target, targetProfile: target },
    request,
    text,
    () => active(saved),
    check
  ).catch(() => null)
  if (!active(saved) || (await identify(gateway)) !== saved.remote || !active(saved)) {
    return
  }
  // Only the result of this admission is returned, never the last message from a different turn.
  await desktopRpc(remote, {
    op: 'answer',
    device,
    key,
    request,
    ...(reply && Array.from(reply).length <= 65536 ? { text: reply } : { failed: true })
  })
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
    if (Date.now() >= localCheckedUntil) {
      const { local, bots } = await localBots()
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
    if (remote !== saved.remote) {
      publish('changed')
      return
    }
    const result = await desktopRpc(route(saved.gateway), { op: 'poll', device: saved.device, key: saved.key })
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
    publish('online')
    if (result.state === 'claimed') {
      void dispatch(saved, result).catch(() => {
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
  }
}

export function startDesktopSharing() {
  if (timer || !sharingHost()) {
    return
  }
  pair = stored()
  timer = setInterval(() => {
    void tick()
  }, 4000)
  publish(pair ? 'connecting' : 'idle')
  void tick()
}

export function stopDesktopSharing() {
  clearInterval(timer)
  timer = undefined
  pair = null
  localCheckedUntil = 0
  publish('idle')
}
