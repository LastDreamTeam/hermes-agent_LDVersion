import { type RefObject, useEffect, useState } from 'react'

import type { CanonicalGroupEvent } from './canonical-group-history'
import { type CanonicalGroupBinding, canonicalGroupRequest } from './canonical-groups'

export const ROOM_LOG_PAGE = 100

interface LogPage {
  events: CanonicalGroupEvent[]
  authority?: { epoch?: number }
  has_more?: boolean
}

export interface RoomLog {
  epoch?: number
  log: CanonicalGroupEvent[]
}

/** A room log is contiguous. Ignore an overlapping prefix but never stitch across a hole. */
export function roomLogPageAfter<T extends { seq: number }>(cursor: number, page: readonly T[]): null | T[] {
  const fresh = page.filter(event => event.seq > cursor)

  return fresh.every((event, index) => event.seq === cursor + index + 1) ? fresh : null
}

/** A gateway can split a range into several pages to respect its byte budget.
 * Hold a fixed high-water mark so new traffic can't postpone the first paint. */
export async function readRoomRange(binding: CanonicalGroupBinding, cursor: number, through: number | undefined,
  epoch: number | undefined, current: () => boolean, invalidCursor: string) {
  const pages: CanonicalGroupEvent[][] = []

  while (through === undefined || cursor < through) {
    const limit = through === undefined ? ROOM_LOG_PAGE : Math.min(ROOM_LOG_PAGE, through - cursor)
    const page = await canonicalGroupRequest<LogPage>(binding, 'groups.log', { room_id: binding.roomId, since_seq: cursor, limit })

    if (!current()) {return null}
    if (epoch !== undefined && page.authority?.epoch !== undefined && page.authority.epoch !== epoch) {
      throw new Error(invalidCursor)
    }
    const fresh = roomLogPageAfter(cursor, page.events)

    if (!fresh || (page.has_more && !fresh.length)) {throw new Error(invalidCursor)}
    if (fresh.length) {
      const accepted = through !== undefined && fresh.length > limit ? fresh.slice(0, limit) : fresh
      pages.push(accepted)
      cursor = accepted[accepted.length - 1].seq
    }
    if (!page.has_more) {
      if (through !== undefined && cursor < through) {throw new Error(invalidCursor)}
      break
    }
  }

  return pages
}

interface EarlierRoomLog {
  binding: CanonicalGroupBinding
  first?: CanonicalGroupEvent
  visible: boolean
  applied: RefObject<RoomLog | null>
  reading: RefObject<unknown>
  commitLog: (log: RoomLog) => void
  invalidCursor: string
}

/** The overview needs old files and links and Continue needs the complete discussion.
 * Fill one older page per idle interval, independently of incoming messages. The boundary
 * object survives appends but never a reset, a re-host or a different room. */
export function useEarlierRoomLog({ binding, first, visible, applied, reading, commitLog, invalidCursor }: EarlierRoomLog) {
  const [attempt, setAttempt] = useState(0)
  const [failedAt, setFailedAt] = useState<CanonicalGroupEvent>()

  useEffect(() => {
    if (!visible || !first || first.seq <= 1) {return}
    const through = first.seq - 1
    let cancelled = false
    const current = () => !cancelled && applied.current?.log[0] === first

    const next = async () => {
      if (!current()) {return}
      if (reading.current) {
        timer = setTimeout(next, 200)

        return
      }

      try {
        const pages = await readRoomRange(binding, Math.max(0, through - ROOM_LOG_PAGE), through,
          applied.current?.epoch, current, invalidCursor)
        const base = applied.current

        if (!pages || !current() || !base) {return}
        commitLog({ epoch: base.epoch, log: pages.flat().concat(base.log) })
      } catch {
        if (current()) {setFailedAt(first)}
      }
    }
    let timer = setTimeout(next, 200)

    return () => { cancelled = true; clearTimeout(timer) }
  }, [applied, attempt, binding, commitLog, first, invalidCursor, reading, visible])

  return {
    failed: !!first && failedAt === first,
    retry: () => { setFailedAt(undefined); setAttempt(value => value + 1) }
  }
}
