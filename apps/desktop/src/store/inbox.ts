/**
 * Inbox: finished scheduled-job (cron) runs, newest first, with a backend read
 * state. The gateway is the authority (`inbox.list` / `inbox.read`, profile
 * scoped). Only merge responses from this connection's own profile roster.
 * The foreground socket's home can differ from every chat currently shown.
 *
 * Read state is the backend session-unread watermark, so opening the run
 * anywhere (sidebar, another surface) clears it too; the next refresh shows
 * that. `markInboxItemRead` is the explicit write from the Inbox view:
 * optimistic, rolled back on failure, and a list page that lands mid-write
 * cannot repaint the old value over it.
 *
 * New-result notifications fire only for runs that FINISH after the first list
 * in a scope (the baseline): a run first seen while still running notifies
 * when it completes; nothing replays on launch, reconnect or profile switch.
 */
import { atom, batch } from 'nanostores'

import { INBOX_ROUTE } from '@/app/routes'
import { translateNow } from '@/i18n'
import { isMissingRpcMethod } from '@/lib/gateway-rpc'
import { $activeConnectionId } from '@/store/connections'
import { requestGatewayForAgent } from '@/store/gateway'
import { recordIaAction } from '@/store/ia-metrics'
import {
  $changeEventsAvailable,
  $sessionsChangeTick,
  sessionsChangeNoticeForTick,
  sessionsNoticeMatchesOwner
} from '@/store/live-sync'
import { dispatchNativeNotification } from '@/store/native-notifications'
import { notify } from '@/store/notifications'
import { $activeGatewayProfile, $profilesByConnection } from '@/store/profile'
import { $gatewayState } from '@/store/session'

export interface InboxItem {
  session_id: string
  job_id: string
  job_name: string
  /** Unix seconds. */
  delivered_at: number
  preview: string
  unread: boolean
  running: boolean
}

interface InboxListResponse {
  items: InboxItem[]
  unread_count: number
}

interface InboxReadResponse {
  session_id: string
  unread: boolean
}

// The whole server window: `inbox.list` reads only the newest 200
// runs (`LIST_MAX`, gateway/session_inbox.py) and counts `unread_count` over that same
// window, so asking for all of it keeps every counted unread run listed.
const INBOX_LIST_LIMIT = 200
// A cron run's finish moves state.db several times in a row; one list read
// after the burst settles is enough.
const TICK_COALESCE_MS = 1_500
// Older backends broadcast no change events: poll slowly instead.
const BACKSTOP_POLL_MS = 60_000

// A run ID is only unique in its owner's store. Stamp the requested source,
// never accept an owner field from the RPC response.
export interface OwnedInboxItem extends InboxItem {
  connectionId: null | string
  profile: string
}

interface InboxSource {
  profile: string
  unread: number
  status: 'loading' | 'loaded' | 'failed' | 'unsupported'
}

export const $inboxSources = atom<InboxSource[]>([])
export const $inboxItems = atom<OwnedInboxItem[]>([])
export const $inboxUnreadCount = atom(0)
/** False until a backend answers `inbox.list`; false again on -32601 (older
 *  backend). Hides the sidebar entry rather than showing a dead page. */
export const $inboxAvailable = atom(false)
/** True once the current scope's first list landed (the page's loading gate). */
export const $inboxLoaded = atom(false)
/** True when the current scope's first list failed (nothing to show yet), so
 *  the page offers Retry instead of loading forever. Cleared by a landed list. */
export const $inboxLoadError = atom(false)

interface Mailbox extends InboxSource {
  connectionId: null | string
  items: OwnedInboxItem[]
  /** Completed runs in the last server window. Null = no baseline yet. */
  settled: null | Set<string>
  pendingWrites: Map<string, boolean>
}

const mailboxes = new Map<string, Mailbox>()
const queued = new Set<Mailbox>()
// Only one window per app raises new-result alerts; peers just mirror the list.
let announces = true
const reading = new Set<Mailbox>()
const MAX_READS = 3
let inFlight: null | PromiseWithResolvers<void> = null

function publish(): void {
  const boxes = [...mailboxes.values()]
  const loaded = boxes.some(box => box.settled !== null)

  batch(() => {
    $inboxSources.set(boxes.map(({ profile, unread, status }) => ({ profile, unread, status })))
    $inboxItems.set(boxes.flatMap(box => box.items).sort((a, b) => b.delivered_at - a.delivered_at))
    $inboxUnreadCount.set(boxes.reduce((sum, box) => sum + box.unread, 0))
    $inboxAvailable.set(loaded)
    $inboxLoaded.set(loaded)
    $inboxLoadError.set(!loaded && boxes.length > 0 && boxes.every(box => box.status !== 'loading'))
  })
}

// Bind each read to the roster published for this exact connection. Without
// a registry source (legacy), retain the single-profile route and never guess.
function reconcile(): Mailbox[] {
  const connectionId = $activeConnectionId.get() ?? null
  const roster = connectionId ? $profilesByConnection.get().get(connectionId) : null
  const profiles = new Set(roster?.length ? roster.map(row => row.name) : [$activeGatewayProfile.get()])
  const added: Mailbox[] = []
  const before = mailboxes.size

  for (const [name, box] of mailboxes) {
    if (box.connectionId !== connectionId || !profiles.has(name)) {
      queued.delete(box)
      mailboxes.delete(name)
    }
  }

  for (const profile of profiles) {
    if (!mailboxes.has(profile)) {
      const box: Mailbox = {
        connectionId,
        profile,
        items: [],
        unread: 0,
        status: 'loading',
        settled: null,
        pendingWrites: new Map()
      }
      mailboxes.set(profile, box)
      added.push(box)
    }
  }

  if (added.length || before !== mailboxes.size) {
    publish()
  }

  return added
}

// Object identity also fences a removed profile re-added under the same name.
function isLive(box: Mailbox): boolean {
  return mailboxes.get(box.profile) === box && box.connectionId === ($activeConnectionId.get() ?? null)
}

function announce(fresh: OwnedInboxItem[]): void {
  if (!announces || !fresh.length) {
    return
  }

  const [first] = fresh
  const single = fresh.length === 1
  const title = single ? first.job_name : translateNow('inbox.newResultsTitle', fresh.length)
  const body = single ? first.preview || translateNow('inbox.noPreview') : translateNow('inbox.newResultsBody')

  notify({ icon: 'inbox', kind: 'info', message: body, title })
  // Global: a cron result belongs to no open chat. Fires only while Hermes is
  // in the background; a click lands on the Inbox page via the activate path.
  dispatchNativeNotification({
    activate: INBOX_ROUTE,
    body,
    global: true,
    kind: 'inbox',
    tag: single ? `inbox:${first.connectionId}:${first.profile}:${first.session_id}` : 'inbox',
    title
  })
}

function commit(state: Mailbox, response: InboxListResponse): void {
  const items = (response.items ?? []).map(row => {
    const item = { ...row, profile: state.profile, connectionId: state.connectionId }
    const written = state.pendingWrites.get(item.session_id)

    if (written === undefined) {
      return item
    }

    if (written === item.unread) {
      state.pendingWrites.delete(item.session_id)
    }

    return { ...item, unread: written }
  })

  let unreadCount = response.unread_count ?? items.filter(item => item.unread).length

  for (const [id, written] of state.pendingWrites) {
    const listed = response.items.find(item => item.session_id === id)

    if (listed && listed.unread !== written) {
      unreadCount += written ? 1 : -1
    }
  }

  const finished = items.filter(item => !item.running)

  if (state.settled) {
    const settled = state.settled

    // The first routine result to land in an Inbox that had none (one alerting window counts it).
    if (announces && settled.size === 0 && finished.length > 0) {
      recordIaAction('ia.first_result.proactive', 'state')
    }

    announce(finished.filter(item => item.unread && !settled.has(item.session_id)))
  }

  state.settled = new Set(finished.map(item => item.session_id))
  state.items = items
  state.unread = Math.max(0, unreadCount)
  state.status = 'loaded'
}

async function fetchOnce(box: Mailbox): Promise<void> {
  try {
    const response = await requestGatewayForAgent<InboxListResponse>(box.connectionId, box.profile, 'inbox.list', {
      limit: INBOX_LIST_LIMIT
    })

    if (!isLive(box)) {
      return
    }

    commit(box, response)
  } catch (error) {
    if (!isLive(box)) {
      return
    }

    box.status = isMissingRpcMethod(error) ? 'unsupported' : 'failed'
    // Keep transiently offline results with a retry indicator. Never retain
    // rows after losing authorization or the underlying method.
    if (
      box.status === 'unsupported' ||
      /permission_denied|profile_mismatch|unauthorized|forbidden|401|403/i.test(String(error))
    ) {
      box.items = []
      box.unread = 0
      box.settled = null
      box.pendingWrites.clear()
    }
  }
  publish()
}

// Reads in different profiles do not wait for each other. Never overlap two
// snapshots of the same mailbox, even when refresh and change notices race.
function drain(): void {
  for (const box of queued) {
    if (reading.size >= MAX_READS) {
      break
    }
    if (reading.has(box)) {
      continue
    }
    queued.delete(box)
    reading.add(box)
    void fetchOnce(box).finally(() => {
      reading.delete(box)
      drain()
    })
  }

  if (!reading.size) {
    inFlight?.resolve()
    inFlight = null
  }
}

function schedule(boxes: Iterable<Mailbox>): Promise<void> {
  for (const box of boxes) {
    if (isLive(box)) {
      queued.add(box)
    }
  }

  if (inFlight) {
    queueMicrotask(drain)
    return inFlight.promise
  }
  if (!queued.size) {
    return Promise.resolve()
  }
  inFlight = Promise.withResolvers<void>()
  drain()
  return inFlight.promise
}

export function refreshInbox(): Promise<void> {
  reconcile()
  return schedule(mailboxes.values())
}

function paintUnread(box: Mailbox, sessionId: string, unread: boolean): boolean {
  const index = box.items.findIndex(item => item.session_id === sessionId)

  if (index === -1 || box.items[index].unread === unread) {
    return false
  }

  box.items = box.items.map((item, i) => (i === index ? { ...item, unread } : item))
  box.unread = Math.max(0, box.unread + (unread ? 1 : -1))
  publish()

  return true
}

/** Mark one run read (or unread): paint now, write `inbox.read`, roll back if
 *  the backend refuses. No-op when the row is unknown or already in that state. */
export async function markInboxItemRead(item: OwnedInboxItem, read = true): Promise<void> {
  const { connectionId, profile, session_id: sessionId } = item
  const state = mailboxes.get(profile)

  if (!state || !isLive(state) || !state.items.includes(item) || !paintUnread(state, sessionId, !read)) {
    return
  }

  state.pendingWrites.set(sessionId, !read)

  try {
    await requestGatewayForAgent<InboxReadResponse>(connectionId, profile, 'inbox.read', {
      read,
      session_id: sessionId
    })
  } catch (error) {
    if (!isLive(state) || state.pendingWrites.get(sessionId) !== !read) {
      return
    }

    state.pendingWrites.delete(sessionId)
    paintUnread(state, sessionId, read)
    throw error
  }
}

/** Keep the inbox live for the window's life: refetch on gateway open and on
 *  scope change, on each (coalesced) `sessions.changed` tick, and on a slow
 *  poll only while the backend cannot push change events. Call once at boot
 *  from each full-shell window; `announce` only in the one that owns alerts. */
export function watchInbox({ announce: raiseAlerts = true }: { announce?: boolean } = {}): () => void {
  announces = raiseAlerts
  let tickTimer: null | ReturnType<typeof setTimeout> = null
  let pollTimer: null | ReturnType<typeof setInterval> = null

  const open = () => $gatewayState.get() === 'open'

  const refreshIfOpen = () => {
    if (open()) {
      void refreshInbox()
    }
  }

  const syncPoll = () => {
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }

    if (open() && !$changeEventsAvailable.get()) {
      pollTimer = setInterval(refreshIfOpen, BACKSTOP_POLL_MS)
    }
  }

  const changed = new Set<Mailbox>()

  const onTick = (tick: number) => {
    const notice = sessionsChangeNoticeForTick(tick)
    for (const box of mailboxes.values()) {
      if (sessionsNoticeMatchesOwner(notice, box.connectionId, box.profile)) {
        changed.add(box)
      }
    }

    if (changed.size && tickTimer === null) {
      tickTimer = setTimeout(() => {
        tickTimer = null
        if (open()) {
          void schedule(changed)
        }
        changed.clear()
      }, TICK_COALESCE_MS)
    }
  }

  const onRoster = () => {
    const added = reconcile()
    if (open() && added.length) {
      void schedule(added)
    }
  }

  const onScopeOrState = () => {
    reconcile()
    syncPoll()
    refreshIfOpen()
  }

  const unsubscribers = [
    $gatewayState.listen(onScopeOrState),
    $activeGatewayProfile.listen(onRoster),
    $profilesByConnection.listen(onRoster),
    $activeConnectionId.listen(onScopeOrState),
    $changeEventsAvailable.listen(syncPoll),
    $sessionsChangeTick.listen(onTick)
  ]

  onScopeOrState()

  return () => {
    unsubscribers.forEach(unsubscribe => unsubscribe())

    if (tickTimer !== null) {
      clearTimeout(tickTimer)
    }

    if (pollTimer !== null) {
      clearInterval(pollTimer)
    }
  }
}

/** @internal Tests: forget scope, baseline and in-flight bookkeeping. */
export function _resetInboxForTests(): void {
  mailboxes.clear()
  queued.clear()
  reading.clear()
  inFlight?.resolve()
  inFlight = null
  $inboxSources.set([])
  announces = true
  $inboxItems.set([])
  $inboxUnreadCount.set(0)
  $inboxAvailable.set(false)
  $inboxLoaded.set(false)
  $inboxLoadError.set(false)
}
