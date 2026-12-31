import './inbox.css'

import { useStore } from '@nanostores/react'
import type * as React from 'react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'

import { TitlebarIcon } from '@/app/shell/titlebar-icon'
import { PageLoader } from '@/components/page-loader'
import { AgentOrb } from '@/components/ui/agent-orb'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { RowButton } from '@/components/ui/row-button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { MINUTE, relativeTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { $activeConnectionId } from '@/store/connections'
import {
  $inboxItems,
  $inboxLoaded,
  $inboxLoadError,
  $inboxSources,
  type InboxRow,
  markInboxItemRead,
  openConnectionInbox,
  refreshInbox
} from '@/store/inbox'
import { notifyError } from '@/store/notifications'
import { $profilesByConnection, profileLabel } from '@/store/profile'
import { forgetSessionOwnerHintsForSession, requestSessionResume } from '@/store/session'
import { canOpenSessionOwner } from '@/store/session-owner-open'
import { sessionOwnerRouteFromRow } from '@/store/session-request-router'
import { usePortalShell } from '@/store/shell-variant'
import type { SessionInfo } from '@/types/hermes'

import { openCronRun } from '../cron/open-cron-run'
import { useRefreshHotkey } from '../hooks/use-refresh-hotkey'
import { openSession } from '../open-session'
import { PageSearchShell } from '../page-search-shell'
import { PageHeader } from '../redesign/page-header'
import { CRON_ROUTE } from '../routes'

type InboxRun = Pick<
  SessionInfo,
  'connection_id' | 'ended_at' | 'id' | 'last_active' | 'profile' | 'scheduler_owned' | 'source'
>

type InboxViewProps = React.ComponentProps<'section'>

/** The SessionInfo-shaped row `openCronRun` judges. A finished item is closed
 *  (writable: the first reply continues it). A running item is open and NOT
 *  scheduler-owned, which `isResumableCronRun` reads as view-only: the server
 *  converts only a finished item, so a live composer would just fail on send. */
export function inboxRun(item: InboxRow): InboxRun {
  return {
    connection_id: item.connectionId ?? undefined,
    ended_at: item.running ? null : item.delivered_at,
    id: item.session_id,
    last_active: item.delivered_at,
    profile: item.profile,
    scheduler_owned: false,
    source: 'cron'
  }
}

function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), MINUTE)

    return () => window.clearInterval(id)
  }, [])

  return now
}

const PAGE_SIZE = 50
const ALL = '*'

export function InboxView(props: InboxViewProps) {
  // Never carry a filter or paging position into a different connection.
  const connectionId = useStore($activeConnectionId) ?? null

  return <ConnectionInbox {...props} connectionId={connectionId} key={connectionId} />
}

function ConnectionInbox({ connectionId, ...props }: InboxViewProps & { connectionId: null | string }) {
  const { locale, t } = useI18n()
  const navigate = useNavigate()
  const copy = t.inbox
  const allItems = useStore($inboxItems)
  const sources = useStore($inboxSources)
  const rosters = useStore($profilesByConnection)
  const roster = connectionId ? rosters.get(connectionId) : undefined
  const [filter, setFilter] = useState(ALL)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const multiple = sources.length > 1
  const selected = multiple && sources.some(source => source.profile === filter) ? filter : ALL
  const applies = ({ profile }: { profile: string }) => selected === ALL || profile === selected
  const items = allItems.filter(applies)
  const shown = sources.filter(applies)
  const loaded = useStore($inboxLoaded)
  const loading = shown.some(source => source.status === 'loading')
  const failed = shown.filter(source => source.status === 'failed' || source.status === 'unsupported')
  const loadError = useStore($inboxLoadError) || (failed.length > 0 && !items.length)
  const displayProfiles = new Map(sources.map(source => [source.profile, source.displayProfile]))
  const label = (profile: string) => {
    const name = displayProfiles.get(profile) ?? profile
    const row = roster?.find(candidate => candidate.name === name)
    const title = row ? profileLabel(row) : name

    return roster?.some(candidate => candidate.name !== name && profileLabel(candidate) === title)
      ? `${title} (${profile})`
      : title
  }
  const description = multiple && selected === ALL ? copy.multiDesc : copy.emptyDesc
  const now = useMinuteClock()
  const [refreshing, setRefreshing] = useState(false)

  const refresh = async () => {
    setRefreshing(true)

    try {
      await refreshInbox()
    } finally {
      setRefreshing(false)
    }
  }

  useRefreshHotkey(() => void refresh())

  useEffect(openConnectionInbox, [])

  const open = (item: InboxRow) => {
    if (item.connectionId !== ($activeConnectionId.get() ?? null) || !$inboxItems.get().includes(item)) {
      return
    }

    const run = inboxRun(item)
    const ownerRoute = sessionOwnerRouteFromRow(run)

    // Reject an already-open twin before changing its write gate, resume hint or watermark.
    if (!canOpenSessionOwner(run.id, ownerRoute)) {
      return
    }

    openCronRun(run, id => {
      if (!ownerRoute) {
        forgetSessionOwnerHintsForSession(id)
      }

      requestSessionResume(id, ownerRoute)
      openSession(id, navigate, 'in-place', { ownerRoute, workspaceMode: 'sessions' })
    })

    if (item.unread) {
      markInboxItemRead(item).catch(error => notifyError(error, copy.markReadFailed))
    }
  }

  const portal = usePortalShell()

  const refreshControl = (
    <div className="flex min-w-0 items-center gap-2">
      {multiple && (
        <Select
          onValueChange={value => {
            setFilter(value)
            setLimit(PAGE_SIZE)
          }}
          value={selected}
        >
          <SelectTrigger aria-label={t.commandCenter.allAgents} className="w-auto max-w-56" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>
              {t.commandCenter.allAgents} · {copy.unreadCount(sources.reduce((sum, source) => sum + source.unread, 0))}
            </SelectItem>
            {sources.map(source => (
              <SelectItem key={source.profile} value={source.profile}>
                {label(source.profile)} · {copy.unreadCount(source.unread)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Tip label={refreshing ? copy.refreshing : copy.refresh}>
        <Button
          aria-label={refreshing ? copy.refreshing : copy.refresh}
          className="text-(--ui-text-tertiary) hover:bg-(--chrome-action-hover) hover:text-foreground"
          disabled={refreshing}
          onClick={() => void refresh()}
          size="icon-titlebar"
          variant="ghost"
        >
          {refreshing ? <TitlebarIcon name="loading" spinning /> : <TitlebarIcon name="refresh" />}
        </Button>
      </Tip>
    </div>
  )

  const body =
    !items.length && loading ? (
      <PageLoader label={copy.loading} />
    ) : loadError && !items.length ? (
      <div className="grid h-full place-items-center px-6">
        <ErrorState title={copy.loadFailed}>
          <Button disabled={refreshing} onClick={() => void refresh()} size="sm" variant="outline">
            {t.common.retry}
          </Button>
        </ErrorState>
      </div>
    ) : !loaded ? (
      <PageLoader label={copy.loading} />
    ) : items.length === 0 ? (
      // A page surface, like the sibling pages' empty states: the redesign caps the line width there.
      <div className="grid h-full place-items-center px-6" data-page-surface="">
        <EmptyState
          action={
            <Button onClick={() => navigate(CRON_ROUTE)} size="sm" variant="outline">
              {t.sidebar.nav.cron}
            </Button>
          }
          description={description}
          title={copy.emptyTitle}
        />
      </div>
    ) : (
      <div className="h-full overflow-y-auto [scrollbar-gutter:stable]" key={selected}>
        {loading && (
          <p className="text-center text-xs text-muted-foreground" role="status">
            {copy.loading}
          </p>
        )}
        {failed.length > 0 && (
          <p className="mb-2 text-center text-xs text-muted-foreground" role="status">
            {copy.loadFailed} · {failed.map(row => label(row.profile)).join(', ')}
            <Button disabled={refreshing} onClick={() => void refresh()} size="sm" variant="ghost">
              {t.common.retry}
            </Button>
          </p>
        )}
        <ul className="mx-auto flex max-w-3xl flex-col gap-2 px-3 pt-1 pb-3">
          {items.slice(0, limit).map(item => (
            <li key={item.key}>
              <RowButton
                className="flex w-full items-start gap-2.5 rounded-(--portal-radius-settings-card,var(--radius-xl)) bg-(--ui-bg-card) px-4 py-3 text-left hover:bg-[image:linear-gradient(var(--portal-surface-row-hover,var(--chrome-action-hover)),var(--portal-surface-row-hover,var(--chrome-action-hover)))] focus-visible:bg-[image:linear-gradient(var(--portal-surface-row-hover,var(--chrome-action-hover)),var(--portal-surface-row-hover,var(--chrome-action-hover)))] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40"
                onClick={() => open(item)}
              >
                <span
                  aria-label={item.unread ? copy.unread : undefined}
                  className={cn(
                    'mt-1.5 size-1.5 shrink-0 rounded-full',
                    item.unread ? 'bg-(--ui-success)' : 'bg-transparent'
                  )}
                  role={item.unread ? 'status' : undefined}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  {multiple && (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <AgentOrb
                        connectionId={item.connectionId}
                        profile={displayProfiles.get(item.profile) ?? item.profile}
                        size={16}
                      />
                      <span className="truncate">{label(item.profile)}</span>
                    </span>
                  )}
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        'min-w-0 truncate text-[0.8125rem]',
                        item.unread ? 'font-semibold text-foreground' : 'font-medium text-(--ui-text-secondary)'
                      )}
                    >
                      {item.job_name}
                    </span>
                    {!multiple && (
                      <span className="max-w-1/3 truncate text-xs text-(--ui-text-tertiary)">
                        {label(item.profile)}
                      </span>
                    )}
                    {item.running && (
                      <Badge size="xs" variant="warn">
                        {copy.running}
                      </Badge>
                    )}
                    <span className="ml-auto shrink-0 text-[0.6875rem] text-(--ui-text-tertiary) tabular-nums">
                      {relativeTime(item.delivered_at * 1000, now, locale)}
                    </span>
                  </span>
                  <span className="line-clamp-2 text-xs leading-relaxed text-(--ui-text-tertiary)">
                    {item.preview || copy.noPreview}
                  </span>
                </span>
              </RowButton>
            </li>
          ))}
        </ul>
        {items.length > limit && (
          <Button className="mx-auto flex" onClick={() => setLimit(n => n + PAGE_SIZE)} size="sm" variant="ghost">
            {t.sidebar.loadMore}
          </Button>
        )}
      </div>
    )

  // The redesign's routed page: the same H1, description and rows as Library and Routines. Classic
  // keeps the shared search shell (and its compact top strip) exactly as it was.
  if (portal) {
    return (
      <section {...props} aria-label={copy.title} className={cn('inbox-page', props.className)} data-page-surface="">
        <div className="inbox-stage page-stage">
          <PageHeader
            actions={refreshControl}
            description={items.length === 0 ? undefined : description}
            title={copy.title}
          />
          <div className="inbox-body">{body}</div>
        </div>
      </section>
    )
  }

  return (
    <PageSearchShell
      {...props}
      searchHidden={items.length === 0}
      searchTrailingAction={refreshControl}
      tabs={[{ id: 'all', label: copy.title, meta: loaded && !loadError ? items.length : null }]}
    >
      {body}
    </PageSearchShell>
  )
}
