import { host } from '@hermes/plugin-sdk'

import type { ProfileRoute } from './types'

/** The controlled profile's live viewer emits this admission's deltas. Never
 * recover missing deltas from the transcript: it may contain private turns.
 * The final receipt always supersedes this best-effort progress. */
export function streamPeerAnswer(
  route: ProfileRoute,
  session: string,
  admission: string,
  active: () => boolean,
  progress: (text: string) => Promise<void>
) {
  if (typeof host.onEvent !== 'function') {
    return
  }
  let text = ''
  let latest = -1
  let segment = -1
  let sent = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let sending = false

  const schedule = () => {
    if (!timer && !sending && !stopped && text && text !== sent) {
      timer = setTimeout(() => {
        timer = undefined
        if (!text || stopped || !active()) {
          return
        }
        sending = true
        sent = text
        void progress(sent)
          .catch(() => undefined)
          .finally(() => {
            sending = false
            schedule()
          })
      }, 400)
    }
  }

  const off = host.onEvent('message.delta', event => {
    if (
      event.replayed ||
      event.session_id !== session ||
      event.admission_id !== admission ||
      (event.connectionId && event.connectionId !== route.connectionId) ||
      (event.profile && event.profile !== route.targetProfile) ||
      (event.seq !== undefined && event.seq <= latest) ||
      !active()
    ) {
      return
    }
    if (event.seq !== undefined) {
      latest = event.seq
    }
    const delta = event.payload as { text?: string | null; segment?: number; offset?: number } | undefined
    if (delta?.text === null) {
      text = ''
      return
    }
    if (typeof delta?.text !== 'string') {
      return
    }
    if (typeof delta.segment === 'number') {
      if (delta.segment < segment) {
        return
      }
      if (delta.segment !== segment) {
        text = ''
        segment = delta.segment
      }
    }
    // Do not display a partial answer with gaps after a disconnect.
    if ((delta.offset !== undefined && delta.offset !== text.length) || text.length + delta.text.length > 65536) {
      return
    }
    text += delta.text
    schedule()
  })
  return () => {
    stopped = true
    clearTimeout(timer)
    off()
  }
}
