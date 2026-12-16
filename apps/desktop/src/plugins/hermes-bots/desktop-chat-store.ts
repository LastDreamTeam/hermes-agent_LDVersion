import { atom } from '@hermes/plugin-sdk'

import { type DesktopPeer, desktopRequestId, sendDesktopMessage } from './desktop-peers'

export interface Exchange {
  text: string
  answer: string
  at: number
}
export interface Chat {
  thread: string
  draft: string
  messages: Exchange[]
  pending?: { request: string; text: string; at: number; partial?: string }
  error?: string
  needsCheck?: boolean
}
export interface Channel {
  key: string
  machine: string
  device: string
  bot: DesktopPeer['bots'][number]
  online: boolean
  version: number
  chats: Chat[]
  cache?: string
}

// The browser has no authority to read the Desktop's private transcript. The cache contains
// only this tab's own exchanges, indexed by the authenticated operator and pairing. Do not
// persist a guest or an unscoped installation. Session ids stay on the Desktop.
export const $desktopChannels = atom<Record<string, Channel>>({})
const empty = (thread = ''): Chat => ({ thread, draft: '', messages: [] })
const hex = /^[a-f0-9]{32}$/
export function channelKey(peer: DesktopPeer, profile: string) {
  return JSON.stringify([peer.id, peer.scope || '', profile])
}

function restore(cache?: string): Chat[] {
  if (cache) {
    try {
      const chats: Chat[] = JSON.parse(sessionStorage.getItem(cache) || 'null')
      if (
        Array.isArray(chats) &&
        chats[0]?.thread === '' &&
        chats.every(
          (c, i) =>
            (!i || hex.test(c.thread)) &&
            typeof c.draft === 'string' &&
            Array.isArray(c.messages) &&
            c.messages.every(
              m => typeof m.text === 'string' && typeof m.answer === 'string' && Number.isFinite(m.at)
            ) &&
            (!c.pending ||
              (typeof c.pending.text === 'string' && hex.test(c.pending.request) && Number.isFinite(c.pending.at)))
        )
      ) {
        return chats
      }
    } catch {
      /* Storage is optional, a failed read is never a reason to send. */
    }
  }
  return [empty()]
}

function remember(channel: Channel) {
  if (!channel.cache) {
    return
  }
  try {
    // Bound tab storage. The authoritative copy is always on the source computer.
    const rows = channel.chats.map(c => ({
      ...c,
      messages: c.messages.slice(-50),
      pending: c.pending && { ...c.pending, partial: undefined }
    }))
    sessionStorage.setItem(channel.cache, JSON.stringify(rows))
  } catch {
    try {
      sessionStorage.removeItem(channel.cache)
    } catch {
      /* Private storage unavailable. */
    }
  }
}

export function machineLabel(peer: DesktopPeer, peers: DesktopPeer[]) {
  if (!peers.some(p => p.id !== peer.id && p.name === peer.name)) {
    return peer.name
  }
  let size = 6
  while (
    size < peer.id.length &&
    peers.some(p => p.id !== peer.id && p.name === peer.name && p.id.slice(-size) === peer.id.slice(-size))
  ) {
    size++
  }
  return peer.name + ' · ' + peer.id.slice(-size)
}

export function updateChannels(peers: DesktopPeer[], stale = false) {
  const old = $desktopChannels.get()
  const current: Record<string, Channel> = {}
  for (const peer of peers) {
    for (const bot of peer.bots) {
      const key = channelKey(peer, bot.profile)
      const cache = peer.scope && /^[0-9a-f]{64}$/.test(peer.scope) ? 'hermes:shared-chat:' + key : undefined
      const title = peer.bots.some(row => row.profile !== bot.profile && row.title === bot.title)
        ? bot.title + ' · ' + bot.profile
        : bot.title || bot.profile
      current[key] = {
        key,
        device: peer.id,
        machine: machineLabel(peer, peers),
        bot: { ...bot, title },
        online: !stale && peer.online,
        version: peer.version ?? 1,
        cache,
        chats: old[key]?.chats ?? restore(cache)
      }
    }
  }
  for (const [key, c] of Object.entries(old)) {
    if (!current[key] && c.cache) {
      try {
        sessionStorage.removeItem(c.cache)
      } catch {
        /* Disabled storage. */
      }
    }
  }
  $desktopChannels.set(current)
  // A refresh may have lost the visible workspace. Read the original request only.
  for (const c of Object.values(current)) {
    if (!old[c.key]) {
      for (const chat of c.chats) {
        if (chat.pending) {
          void deliver(c, chat, true)
        }
      }
    }
  }
}

function setChats(c: Channel, chats: Chat[], persist = true) {
  const next = { ...c, chats }
  $desktopChannels.set({ ...$desktopChannels.get(), [c.key]: next })
  if (persist) {
    remember(next)
  }
}

export function newSideChat(key: string) {
  const c = $desktopChannels.get()[key]
  if (!c?.online || c.version < 2) {
    return
  }
  const unused = c.chats.find(t => !!t.thread && !t.messages.length && !t.draft && !t.pending && !t.error)
  if (unused) {
    return unused.thread
  }
  const thread = desktopRequestId()
  setChats(c, [c.chats[0], empty(thread), ...c.chats.slice(1)])
  return thread
}

export function patchChat(key: string, thread: string, patch: Partial<Chat>, persist = true) {
  const c = $desktopChannels.get()[key]
  if (c) {
    setChats(
      c,
      c.chats.map(row => (row.thread === thread ? { ...row, ...patch } : row)),
      persist
    )
  }
}

export function canSubmit(c: Channel, chat: Chat) {
  const s = chat.draft.trim()
  return (
    c.online &&
    (!chat.thread || c.version >= 2) &&
    !chat.needsCheck &&
    !c.chats.some(row => row.pending) &&
    !!s &&
    !s.startsWith('/') &&
    (s.length <= 8000 || Array.from(s).length <= 8000)
  )
}

export function submitDesktopChat(key: string, thread: string) {
  const c = $desktopChannels.get()[key]
  const chat = c?.chats.find(row => row.thread === thread)
  if (!chat || !canSubmit(c, chat)) {
    return
  }
  const pending = { request: desktopRequestId(), text: chat.draft.trim(), at: Date.now() }
  const patch = { pending, draft: '', error: undefined, needsCheck: false }
  patchChat(key, thread, patch)
  void deliver(c, { ...chat, ...patch }, false)
}

async function deliver(owner: Channel, chat: Chat, resume: boolean) {
  const pending = chat.pending
  if (!pending) {
    return
  }
  const { request, text, at } = pending
  const { key } = owner
  const { thread } = chat
  const stillOurs = () =>
    $desktopChannels.get()[key]?.chats.some(t => t.thread === thread && t.pending?.request === request)
  try {
    const answer = await sendDesktopMessage(owner.device, owner.bot.profile, text, {
      request,
      resume,
      thread,
      fresh: !!thread && !chat.messages.length,
      onProgress: partial => {
        if (stillOurs()) {
          patchChat(key, thread, { pending: { ...pending, partial } }, false)
        }
      }
    })
    if (stillOurs()) {
      patchChat(key, thread, { pending: undefined, messages: [...chat.messages, { text, at, answer }].slice(-100) })
    }
  } catch (error) {
    if (!stillOurs()) {
      return
    }
    const needsCheck = !(error instanceof Error && 'needsCheck' in error && error.needsCheck === false)
    patchChat(key, thread, {
      pending: undefined,
      draft: text,
      error: error instanceof Error ? error.message : '?',
      needsCheck
    })
  }
}
