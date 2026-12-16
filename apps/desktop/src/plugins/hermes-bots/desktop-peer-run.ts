import { host, randomUuid } from '@hermes/plugin-sdk'

import { CANONICAL_CHAT_TITLE } from './canonical-chat'
import { streamPeerAnswer } from './desktop-peer-stream'
import { retainRouteSocket } from './route-lease'
import type { ProfileRoute } from './types'

interface ChatRow {
  id?: string
  resolved_id?: string
  root_title?: string
  session_id?: string
  title?: string
}

interface Snapshot {
  session_id: string
  stored_session_id?: string
  info?: { profile_name?: string; archived?: boolean }
  running: boolean
  queue_held: boolean
  pending: unknown[]
  prompts: unknown[]
  open_requests?: unknown[]
  pending_connection?: unknown
}

interface DesktopTurn {
  // A saved mapping is generated and consumed exclusively on the Desktop.
  // The browser has only a thread handle, never a local session ID.
  thread?: { session: string } | { reserve(): void; remember(session: string): void }
  progress?: (text: string) => Promise<void>
}

interface Receipt {
  admission_id: string
  ref: { profile_id: string; session_id: string }
  status: 'queued' | 'started' | 'unknown' | 'terminal'
  outcome: string | null
  result?: { completed?: boolean; failed?: boolean; interrupted?: boolean; error?: unknown; final_response?: string }
}

const WAIT_MS = 300_000
const busy = new Set<string>()
const stopped = '本机连接或授权已结束。'
const uncertain = '无法确认本机是否已接收消息，请在本机核对原对话，勿重复发送。'
const noReply = '尚未确认本轮回复，请在本机查看原对话，勿重复发送。'
const blocked = '本机对话正在处理消息或等待确认，请先在本机处理。'

function checkActive(active: () => boolean) {
  try {
    if (active()) {
      return
    }
  } catch {
    // A disposed sharing controller is no longer permission to send.
  }
  throw new Error(stopped)
}

// A gateway failure may carry local paths, tool arguments or transcript text.
// Only fixed messages and the matching admission's successful reply cross back.
async function request<T>(
  route: ProfileRoute,
  method: string,
  params: Record<string, unknown>,
  failure: string,
  timeout = 30_000
): Promise<T> {
  try {
    return await host.requestProfile<T>(route, method, { ...params, profile: route.targetProfile }, timeout)
  } catch {
    throw new Error(failure)
  }
}

async function canonicalId(route: ProfileRoute, active: () => boolean): Promise<string> {
  const list = await request<{ sessions: ChatRow[] }>(
    route,
    'session.list',
    { title: CANONICAL_CHAT_TITLE, include_hidden: true, limit: 200 },
    '无法查询本机对话。'
  )
  checkActive(active)
  const matches = Array.isArray(list?.sessions)
    ? list.sessions.filter(row => (row?.root_title || row?.title) === CANONICAL_CHAT_TITLE)
    : []
  const row = matches.length === 1 ? matches[0] : undefined
  // The title belongs to the lineage root. A compressed conversation is served at the resolved owner.
  const session = row?.resolved_id || row?.session_id || row?.id

  if (typeof session !== 'string' || !session) {
    throw new Error('请先在本机打开该智能体的默认对话。')
  }

  return session
}

function ensureIdle(chat: Snapshot, route: ProfileRoute, session: string) {
  if (
    !session ||
    chat?.session_id !== session ||
    chat.info?.archived ||
    (chat.info?.profile_name && chat.info.profile_name !== route.targetProfile)
  ) {
    throw new Error('未确认本机智能体的对话归属。')
  }
  if (
    chat.running !== false ||
    chat.queue_held !== false ||
    chat.pending?.length !== 0 ||
    chat.prompts?.length !== 0 ||
    chat.open_requests?.length ||
    chat.pending_connection
  ) {
    throw new Error(blocked)
  }
}

async function verify(active: () => boolean, recheck?: () => Promise<boolean>) {
  checkActive(active)
  if (
    recheck &&
    (await Promise.resolve()
      .then(recheck)
      .catch(() => false)) !== true
  ) {
    throw new Error(stopped)
  }
  checkActive(active)
}

async function idleChat(
  route: ProfileRoute,
  active: () => boolean,
  thread: DesktopTurn['thread'],
  recheck?: () => Promise<boolean>
): Promise<string> {
  if (thread && 'reserve' in thread) {
    await verify(active, recheck)
    // A titled create can silently adopt a pre-existing local conversation.
    // Mint an untitled, visible GUI session with a Desktop-generated ID.
    thread.reserve()
    const created = await request<Snapshot>(
      route,
      'session.create',
      { source: 'desktop', request_id: randomUuid(), hidden: false, follow_profile_config: true },
      '未确认新对话是否创建，请在本机检查。'
    )
    checkActive(active)
    ensureIdle(created, route, created.session_id)
    if (!created.stored_session_id || created.info?.profile_name !== route.targetProfile) {
      throw new Error('未确认新对话归属。')
    }
    thread.remember(created.stored_session_id)
    return created.session_id
  }
  const session = thread ? thread.session : await canonicalId(route, active)
  const chat = await request<Snapshot>(
    route,
    'session.resume',
    { session_id: session, omit_messages: true },
    '无法连接本机对话。'
  )
  checkActive(active)
  ensureIdle(chat, route, session)
  return session
}

async function reply(route: ProfileRoute, session: string, ack: Receipt, active: () => boolean): Promise<string> {
  const admission = ack?.admission_id
  const owner = ack?.ref?.profile_id

  if (
    typeof admission !== 'string' ||
    !admission ||
    typeof owner !== 'string' ||
    !owner ||
    ack.ref.session_id !== session ||
    !['queued', 'started', 'terminal'].includes(ack.status)
  ) {
    throw new Error(uncertain)
  }

  const until = Date.now() + WAIT_MS
  let failures = 0
  while (Date.now() < until) {
    checkActive(active)
    let receipt: Receipt
    try {
      receipt = await request<Receipt>(
        route,
        'prompt.receipt',
        { session_id: session, admission_id: admission, include_result: true },
        noReply,
        Math.max(1, Math.min(30_000, until - Date.now()))
      )
      failures = 0
    } catch {
      // A dropped socket may reconnect to the same authority. Read only the
      // original admission again, never resubmit the prompt or adopt a new ID.
      if (++failures > 3) {
        throw new Error(noReply)
      }
      await new Promise(resolve => setTimeout(resolve, 1500 * failures))
      continue
    }
    checkActive(active)
    if (
      receipt?.admission_id !== admission ||
      receipt.ref?.profile_id !== owner ||
      receipt.ref.session_id !== session
    ) {
      throw new Error(noReply)
    }
    if (receipt.status === 'terminal') {
      const result = receipt.result
      const text = result?.final_response

      if (
        receipt.outcome !== 'completed' ||
        result?.failed ||
        result?.error ||
        result?.interrupted ||
        result?.completed === false ||
        typeof text !== 'string' ||
        !text.trim()
      ) {
        throw new Error('本机智能体未成功回复，请在本机查看原对话。')
      }

      return text
    }
    if (receipt.status !== 'started' && receipt.status !== 'queued') {
      throw new Error(noReply)
    }
    await new Promise(resolve => setTimeout(resolve, 1500))
  }
  throw new Error(noReply)
}

/** Only the route approved on this Desktop can be used. Never activate a tile or read the last message. */
export async function runDesktopChat(
  route: ProfileRoute,
  id: string,
  text: string,
  active: () => boolean,
  recheck?: () => Promise<boolean>,
  options: DesktopTurn = {}
): Promise<string> {
  const local = { ...route }

  if (
    local.connectionId !== 'local' ||
    local.mode !== 'local' ||
    typeof local.profile !== 'string' ||
    !local.profile.trim() ||
    local.profile.trim() !== local.profile ||
    local.profile !== local.targetProfile
  ) {
    throw new Error('只能连接本机已授权的智能体。')
  }
  if (
    typeof id !== 'string' ||
    !/^[a-zA-Z0-9_.:-]{1,128}$/.test(id) ||
    typeof text !== 'string' ||
    !text.trim() ||
    text.trimStart().startsWith('/')
  ) {
    throw new Error('请发送普通文本，暂不支持斜杠命令。')
  }
  checkActive(active)
  if (busy.has(local.profile)) {
    throw new Error(blocked)
  }
  busy.add(local.profile)
  const release = await retainRouteSocket(local)

  try {
    checkActive(active)
    if (!release) {
      throw new Error('无法连接本机 Hermes，请检查本机网关。')
    }
    const session = await idleChat(local, active, options.thread, recheck)
    await verify(active, recheck)
    // One admission only. A lost acknowledgement never authorizes an identityless resend.
    const ack = await request<Receipt>(
      local,
      'prompt.submit',
      {
        session_id: session,
        text,
        // Explicit null excludes the local composer's staged files. The authority rejects an empty list.
        attachments: null,
        submission_id: `desktop-peer:${id}`
      },
      uncertain
    )
    checkActive(active)
    const stop =
      options.progress && ack?.ref?.session_id === session && ack.admission_id && ack.status !== 'terminal'
        ? streamPeerAnswer(local, session, ack.admission_id, active, options.progress)
        : undefined
    try {
      const answer = await reply(local, session, ack, active)
      checkActive(active)
      return answer
    } finally {
      stop?.()
    }
  } finally {
    busy.delete(local.profile)
    try {
      release?.()
    } catch {
      // Disposing an already-closed local socket cannot change a committed turn.
    }
  }
}
