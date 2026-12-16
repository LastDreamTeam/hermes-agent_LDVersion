import {
  Button,
  Codicon,
  ConfirmDialog,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RowButton,
  Tip,
  useValue
} from '@hermes/plugin-sdk'
import { useEffect, useRef, useState } from 'react'

import {
  $desktopChannels,
  type Channel,
  channelKey,
  type Chat,
  machineLabel,
  newSideChat,
  updateChannels
} from './desktop-chat-store'
import {
  chatLabel,
  DesktopAvatar,
  dismissMissingDesktops,
  openDesktopChat,
  useActiveDesktop,
  useDesktopWords
} from './desktop-chat-workspace'
import { type DesktopPeer, listDesktops, removeDesktop } from './desktop-peers'
import { DesktopSharing } from './desktop-sharing'
import { $sharedBotIndex } from './desktop-sidebar-index'
import { rpcMethodMissing } from './rpc-errors'
import { isBrowserBotHost, isRelayedBrowserSecondaryWindow } from './shared'

function SideChatRow({ channel: c, chat }: { channel: Channel; chat: Chat }) {
  const l = useDesktopWords()
  const active = useActiveDesktop(c, chat.thread)
  return (
    <div className="portal-session-item">
      <RowButton
        aria-current={active ? 'page' : undefined}
        className="portal-session-row"
        onClick={() => openDesktopChat(c, chat.thread)}
      >
        <span className="portal-session-title">{chatLabel(chat, l('新建对话', 'New chat'))}</span>
        {chat.pending && <Codicon className="animate-spin" name="loading" />}
        {chat.error && <Codicon name="warning" />}
      </RowButton>
    </div>
  )
}

function DesktopBotRow({ channel: c, query }: { channel: Channel; query: string }) {
  const l = useDesktopWords()
  const [folded, setFolded] = useState(false)
  const active = useActiveDesktop(c, '')
  const side = c.chats.slice(1)
  const open = !!query || !folded
  const label = c.bot.title + ' · ' + c.machine
  const create = l('新建对话', 'New chat') + ' · ' + label
  const fold = l('其他对话', 'Other chats') + ' · ' + label
  const match = (s: string) => s.toLocaleLowerCase().includes(query)
  const children = match(label) || match(c.bot.profile) ? side : side.filter(t => match(chatLabel(t, '')))
  if (!match(label) && !match(c.bot.profile) && !children.length) {
    return null
  }
  const summary = c.chats.some(t => t.pending)
    ? l('回复中…', 'Working…')
    : side.length
      ? l(side.length + ' 个独立对话', side.length + ' side chats')
      : l('默认对话', 'Bot Chat')
  return (
    <div aria-label={label} data-slot="agent-group" role="group">
      <div
        className="flex min-w-0 items-center rounded-lg"
        data-active-agent={active ? '' : undefined}
        data-slot="agent-heading"
      >
        <RowButton
          aria-current={active ? 'page' : undefined}
          aria-label={label}
          className="portal-agent-chat flex min-w-0 flex-1 items-center gap-2"
          data-appearance="card"
          onClick={() => openDesktopChat(c)}
        >
          <DesktopAvatar bot={c.bot} card />
          <span className="portal-agent-text flex min-w-0 flex-col">
            <span className="portal-agent-name truncate font-medium" dir="auto">
              {c.bot.title}
            </span>
            <span className="portal-agent-subtitle truncate text-xs text-muted-foreground">{summary}</span>
          </span>
        </RowButton>
        {c.version >= 2 && (
          <Tip label={create}>
            <Button
              aria-label={create}
              className="portal-agent-new"
              disabled={!c.online}
              onClick={() => {
                const id = newSideChat(c.key)
                if (id) {
                  setFolded(false)
                  openDesktopChat(c, id)
                }
              }}
              size="icon-xs"
              variant="ghost"
            >
              <Codicon name="add" />
            </Button>
          </Tip>
        )}
        {!!side.length && (
          <Button
            aria-expanded={open}
            aria-label={fold}
            className="portal-agent-collapse"
            disabled={!!query}
            onClick={() => setFolded(!folded)}
            size="icon-xs"
            variant="ghost"
          >
            <Codicon name={open ? 'chevron-up' : 'chevron-down'} />
          </Button>
        )}
      </div>
      {open && children.map(t => <SideChatRow channel={c} chat={t} key={t.thread} />)}
    </div>
  )
}

interface PeerGroupProps {
  peer: DesktopPeer
  name: string
  stale: boolean
  query: string
  onRemove: () => void
}
function PeerGroup({ peer, name, stale, query, onRemove }: PeerGroupProps) {
  const l = useDesktopWords()
  const [folded, setFolded] = useState(false)
  const [info, setInfo] = useState(false)
  const channels = useValue($desktopChannels)
  const bots = peer.bots.map(b => channels[channelKey(peer, b.profile)]).filter(Boolean)
  const open = !!query || !folded
  const date = new Date(peer.lastSeen * 1000)
  const time = peer.lastSeen > 0 && Number.isFinite(date.getTime()) ? date.toLocaleString(l('zh-CN', 'en')) : '—'
  const status = stale ? l('重连中', 'Reconnecting') : peer.online ? l('在线', 'Online') : l('离线', 'Offline')
  const remove = l('移除桌面', 'Remove desktop') + ' · ' + name
  const details = name + ' · ' + status
  if (
    query &&
    ![name, ...bots.flatMap(c => [c.bot.title, c.bot.profile, ...c.chats.slice(1).map(t => chatLabel(t, ''))])].some(
      s => s.toLocaleLowerCase().includes(query)
    )
  ) {
    return null
  }
  return (
    <section aria-label={name} data-open={open} data-slot="gateway-group">
      <div
        className="flex min-w-0 items-center"
        data-slot="gateway-heading"
        data-tone={stale ? 'pending' : peer.online ? 'online' : 'offline'}
      >
        <RowButton
          aria-expanded={open}
          className="portal-machine-row min-w-0 flex-1"
          disabled={!!query}
          onClick={() => setFolded(!folded)}
        >
          <span className="portal-machine-name truncate">{name}</span>
          {!open && <span className="portal-machine-tag">{bots.length}</span>}
        </RowButton>
        <Popover onOpenChange={setInfo} open={info}>
          <PopoverTrigger asChild>
            <button aria-label={details} className="portal-machine-status" title={details} type="button">
              <span className="portal-status-value">{status}</span>
              <span aria-hidden className="portal-status-more">
                <Codicon name="ellipsis" />
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 space-y-2 p-3 text-sm">
            <div className="flex items-center gap-2">
              <Codicon name="device-desktop" />
              <strong className="truncate">{name}</strong>
            </div>
            <div className="text-xs text-muted-foreground">
              {status} · {l('上次在线', 'Last online')} {time}
            </div>
            <p className="text-xs text-muted-foreground">
              {l('由此桌面共享。只能联系机主已选择的智能体。', 'Only agents shared by this desktop can be reached.')}
            </p>
            <Button
              aria-label={remove}
              className="w-full justify-start gap-2 text-destructive"
              onClick={() => {
                setInfo(false)
                onRemove()
              }}
              size="sm"
              variant="ghost"
            >
              <Codicon name="trash" />
              {l('移除桌面', 'Remove desktop')}
            </Button>
          </PopoverContent>
        </Popover>
        <Button
          aria-expanded={open}
          aria-label={name}
          disabled={!!query}
          onClick={() => setFolded(!folded)}
          size="icon-xs"
          variant="ghost"
        >
          <Codicon name={open ? 'chevron-up' : 'chevron-down'} />
        </Button>
      </div>
      {open && (
        <div className="portal-machine-agents">
          {bots.map(c => (
            <DesktopBotRow channel={c} key={c.key} query={query} />
          ))}
        </div>
      )}
    </section>
  )
}

function BrowserDesktops({ query }: { query: string }) {
  const l = useDesktopWords()
  const channels = useValue($desktopChannels)
  useEffect(() => {
    const next = Object.values(channels).map(c =>
      [c.machine, c.bot.title, c.bot.profile, ...c.chats.slice(1).map(t => chatLabel(t, ''))].join('\n').toLowerCase()
    )
    const prev = $sharedBotIndex.get()
    if (next.length !== prev.length || next.some((v, i) => v !== prev[i])) {
      $sharedBotIndex.set(next)
    }
  }, [channels])
  useEffect(
    () => () => {
      $sharedBotIndex.set([])
    },
    []
  )
  const [peers, setPeers] = useState<DesktopPeer[]>([])
  const [stale, setStale] = useState(false)
  const [removing, setRemoving] = useState<DesktopPeer | null>(null)
  const generation = useRef(0)

  useEffect(() => {
    let stopped = false
    let polling = false
    async function refresh() {
      if (polling) {
        return
      }
      polling = true
      const revision = generation.current
      try {
        const rows = await listDesktops()
        if (!stopped && revision === generation.current) {
          updateChannels(rows)
          dismissMissingDesktops()
          setPeers(rows)
          setStale(false)
        }
      } catch (error) {
        if (!stopped && revision === generation.current) {
          setStale(true)
          for (const c of Object.values($desktopChannels.get())) {
            if (c.online) {
              $desktopChannels.set({ ...$desktopChannels.get(), [c.key]: { ...c, online: false } })
            }
          }
          if (rpcMethodMissing(error)) {
            window.clearInterval(timer)
            setPeers([])
            updateChannels([])
            dismissMissingDesktops()
          }
        }
      } finally {
        polling = false
      }
    }
    const timer = window.setInterval(() => void refresh(), 15000)
    void refresh()
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [])

  async function remove(peer: DesktopPeer) {
    await removeDesktop(peer.id)
    generation.current += 1
    const remaining = peers.filter(p => p.id !== peer.id)
    setPeers(remaining)
    updateChannels(remaining, stale)
    dismissMissingDesktops()
    setRemoving(null)
  }

  if (!peers.length && !removing) {
    return null
  }
  return (
    <>
      {stale && (
        <p className="px-2 text-xs text-destructive" role="status">
          {l('正在重连，暂时无法发送。', 'Reconnecting. Sending is paused.')}
        </p>
      )}
      {peers.map(p => (
        <PeerGroup
          key={p.id}
          name={machineLabel(p, peers)}
          onRemove={() => setRemoving(p)}
          peer={p}
          query={query.trim().toLocaleLowerCase()}
          stale={stale}
        />
      ))}
      {removing && (
        <ConfirmDialog
          cancelLabel={l('取消', 'Cancel')}
          confirmLabel={l('确认移除', 'Remove')}
          description={l(
            '移除后，此网关将无法再联系这台电脑上的智能体。已开始的操作不会撤回。再次连接需要在该电脑上重新授权。',
            'This gateway will lose access to the desktop. Running actions will not be undone. Reconnecting requires authorizing it again on the desktop.'
          )}
          destructive
          onClose={() => setRemoving(null)}
          onConfirm={() => remove(removing)}
          open
          title={l('移除桌面', 'Remove desktop') + ' · ' + machineLabel(removing, peers)}
        />
      )}
    </>
  )
}

export function DesktopPeersView({ query = '' }: { query?: string }) {
  if (!isBrowserBotHost()) {
    return <DesktopSharing />
  }
  if (isRelayedBrowserSecondaryWindow()) {
    return null
  }
  return <BrowserDesktops query={query} />
}
