import { host } from '@hermes/plugin-sdk'

import type { ProfileRoute } from './types'

export interface DesktopPeer {
  id: string
  version?: number
  scope?: string
  name: string
  online: boolean
  lastSeen: number
  bots: { profile: string; title: string; avatar?: string }[]
}

interface Response {
  version?: number
  thread?: string
  fresh?: boolean
  install?: string
  state: string
  peers?: DesktopPeer[]
  device?: string
  key?: string
  request?: string
  target?: string
  text?: string
}

export const localRoot: ProfileRoute = {
  connectionId: 'local',
  profile: 'default',
  targetProfile: 'default',
  mode: 'local'
}

export function desktopRpc(route: ProfileRoute, params: Record<string, unknown>) {
  return host.requestProfile<Response>(route, 'desktop.chat', { ...params, profile: 'default' }, 12_000)
}

function errorFor(state: string) {
  const copy: Record<string, [string, string]> = {
    removed: ['这台桌面已移除。', 'Desktop removed.'],
    offline: ['桌面已离线，消息未投递。', 'Desktop offline. Message not delivered.'],
    expired: ['桌面未领取，消息已过期。', 'The desktop did not collect this message before it expired.'],
    invalid: [
      '请选择已分享的智能体并发送普通文本（限 8000 字）。',
      'Choose a shared bot and send plain text (up to 8,000 characters).'
    ],
    busy: ['还有消息正在处理，请稍后再发。', 'Another request is being processed. Please wait.'],
    failed: [
      '未取得正常回复。请在本机打开该智能体，检查原对话是否忙碌或待确认，勿重复执行。',
      'No final reply. Open the bot on Desktop and check for pending work or approvals before retrying.'
    ],
    unknown: [
      '结果未确认，请先核对本机原对话，勿重复发送。',
      'Delivery unknown. Check the original chat on Desktop before sending again.'
    ]
  }
  const lang = document.documentElement.lang || navigator.language
  const error = new Error((Object.hasOwn(copy, state) ? copy[state] : copy.unknown)[lang.startsWith('zh') ? 0 : 1])
  return Object.assign(error, { needsCheck: !['offline', 'expired', 'invalid', 'busy'].includes(state) })
}

export async function listDesktops(): Promise<DesktopPeer[]> {
  const result = await desktopRpc(localRoot, { op: 'list' })
  if (!Array.isArray(result?.peers)) {
    throw errorFor('unknown')
  }
  return result.peers
}

export async function removeDesktop(device: string): Promise<void> {
  const result = await desktopRpc(localRoot, { op: 'remove', device }).catch(() => null)
  if (result?.state !== 'removed') {
    throw errorFor('unknown')
  }
}

export function desktopRequestId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}

interface TurnOptions {
  request?: string
  thread?: string
  fresh?: boolean
  resume?: boolean
  onProgress?: (text: string) => void
}

const pending = new Set<string>()
export async function sendDesktopMessage(
  device: string,
  target: string,
  text: string,
  options: TurnOptions = {}
): Promise<string> {
  const slot = JSON.stringify([device, target])
  if (pending.has(slot)) {
    throw errorFor('busy')
  }
  pending.add(slot)
  try {
    const request = options.request || desktopRequestId()
    const end = Date.now() + 365_000
    // Losing an ACK is not a license to create another admission. Only read after the first send.
    const params = options.resume
      ? { op: 'status', device, request }
      : {
          op: 'send',
          device,
          request,
          target,
          text,
          ...(options.thread ? { thread: options.thread, fresh: !!options.fresh } : {})
        }
    let result = await desktopRpc(localRoot, params).catch(() => null)
    while (Date.now() < end) {
      if (result?.state === 'done' && result.text) {
        return result.text
      }
      if (result && !['queued', 'running'].includes(result.state)) {
        throw errorFor(result.state)
      }
      if (result?.state === 'running' && result.text) {
        options.onProgress?.(result.text)
      }
      await new Promise(resolve => setTimeout(resolve, result ? 1000 : 3500))
      result = await desktopRpc(localRoot, { op: 'status', device, request }).catch(() => null)
    }
    throw errorFor('unknown')
  } finally {
    pending.delete(slot)
  }
}
