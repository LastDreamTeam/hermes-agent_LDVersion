import {
  Button,
  Codicon,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Textarea,
  useI18n
} from '@hermes/plugin-sdk'
import { useEffect, useRef, useState } from 'react'

import { type DesktopPeer, listDesktops, removeDesktop, sendDesktopMessage } from './desktop-peers'
import { DesktopSharing } from './desktop-sharing'
import { rpcMethodMissing } from './rpc-errors'
import { isBrowserBotHost, isRelayedBrowserSecondaryWindow } from './shared'

const labels = {
  zh: {
    desktops: '已连接的桌面',
    online: '在线',
    offline: '离线',
    lastSeen: '上次在线',
    unknown: '未知',
    unavailable: '无法确认桌面状态，已暂停发送，正在自动重连。',
    noBots: '此桌面尚未分享智能体。',
    remove: '移除桌面',
    confirm: '确认移除',
    cancel: '取消',
    warning:
      '移除后，此网关将无法再联系这台电脑上的智能体。已开始的操作不会中止或撤回。再次连接需要在该电脑的 Hermes Desktop 重新授权。',
    description: '仅显示本轮经网页中转的文本。完整历史请在这台电脑的 Bot Chat 中查看。',
    text: '输入消息',
    hint: 'Enter 发送，Shift + Enter 换行',
    send: '发送',
    pending: '等待桌面回复…',
    failed: '未能确认回复。',
    check: '请先在本机核对是否已收到，避免重复发送。',
    checked: '已在本机核对',
    disconnected: '桌面离线，暂时无法发送。',
    you: '你',
    tooLong: '消息最多 8,000 字，请缩短后发送。'
  },
  en: {
    desktops: 'Connected desktops',
    online: 'Online',
    offline: 'Offline',
    lastSeen: 'Last online',
    unknown: 'Unknown',
    unavailable: 'Cannot verify desktop status. Sending is paused while reconnecting.',
    noBots: 'No agents shared yet.',
    remove: 'Remove desktop',
    confirm: 'Remove',
    cancel: 'Cancel',
    warning:
      'This gateway will lose access to the agents on this computer. Actions already started will not be stopped or undone. Reconnect by authorizing it again in Hermes Desktop on that computer.',
    description:
      'Only text relayed through this page for this turn is shown. See Bot Chat on this computer for the full history.',
    text: 'Message',
    hint: 'Enter to send, Shift + Enter for a new line',
    send: 'Send',
    pending: 'Waiting for the desktop…',
    failed: 'Reply not confirmed.',
    check: 'Check the original chat on the desktop before resending.',
    checked: 'I checked the desktop',
    disconnected: 'Desktop offline. Sending is paused.',
    you: 'You',
    tooLong: 'Shorten this message to 8,000 characters or fewer.'
  }
}

type Words = (typeof labels)['en']
type PeerBot = DesktopPeer['bots'][number]
type Turn = { text: string; reply?: string; error?: string; needsCheck?: boolean }

function displayName(name: string, id: string, peers: DesktopPeer[]) {
  const others = peers.filter(item => item.id !== id && item.name === name)
  if (!others.length) {
    return name
  }
  let length = 6
  while (length < id.length && others.some(item => item.id.slice(-length) === id.slice(-length))) {
    length += 1
  }
  return `${name} · ${id.slice(-length)}`
}

// Each keyed row owns only its own draft and pending turn, even while the dialog
// is closed. A late reply has no reference to the newly selected conversation.
function DesktopBotRow({
  id,
  machine,
  bot,
  title,
  online,
  words,
  visible
}: {
  id: string
  machine: string
  bot: PeerBot
  title: string
  online: boolean
  words: Words
  visible: boolean
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [turn, setTurn] = useState<Turn | null>(null)
  const composing = useRef(false)
  const sending = useRef(false)
  const pending = Boolean(turn && !turn.error && !turn.reply)
  const tooLong = draft.length > 8_000 && Array.from(draft.trim()).length > 8_000
  const disabled = pending || !online || !draft.trim() || Boolean(turn?.needsCheck) || tooLong
  const fullTitle = `${title} · ${machine}`

  async function send() {
    if (disabled || sending.current || composing.current) {
      return
    }
    const text = draft.trim()
    sending.current = true
    setTurn({ text })
    try {
      const reply = await sendDesktopMessage(id, bot.profile, text)
      if (!reply.trim()) {
        throw new Error(words.failed)
      }
      setTurn({ text, reply })
      setDraft('')
    } catch (error) {
      const needsCheck = !(error instanceof Error && 'needsCheck' in error && error.needsCheck === false)
      setTurn({ text, error: (error instanceof Error && error.message) || words.failed, needsCheck })
    } finally {
      sending.current = false
    }
  }

  return (
    <>
      {visible && (
        <Button
          aria-label={fullTitle}
          className="w-full min-w-0 justify-start gap-2"
          onClick={() => setOpen(true)}
          size="sm"
          title={fullTitle}
          type="button"
          variant="ghost"
        >
          <Codicon name="comment-discussion" />
          <span className="truncate" dir="auto">
            {title}
          </span>
          {pending && <span className="ml-auto text-muted-foreground">…</span>}
        </Button>
      )}
      {open && (
        <Dialog
          onOpenChange={value => {
            if (!value) {
              composing.current = false
              setOpen(false)
            }
          }}
          open
        >
          <DialogContent className="max-h-[85dvh] max-w-lg overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="wrap-anywhere">{fullTitle}</DialogTitle>
              <DialogDescription>{words.description}</DialogDescription>
            </DialogHeader>
            {turn && (
              <div aria-live="polite" className="flex max-h-[38dvh] flex-col gap-2 overflow-y-auto text-sm" role="log">
                <p
                  aria-label={words.you}
                  className="max-w-[90%] self-end rounded-xl bg-muted px-3 py-2 whitespace-pre-wrap wrap-anywhere"
                  dir="auto"
                >
                  {turn.text}
                </p>
                {pending && <p className="text-muted-foreground">{words.pending}</p>}
                {turn.reply && (
                  <p className="select-text whitespace-pre-wrap wrap-anywhere" dir="auto">
                    {turn.reply}
                  </p>
                )}
                {turn.error && (
                  <>
                    <p className="text-destructive wrap-anywhere" role="alert">
                      {turn.error} {turn.needsCheck && words.check}
                    </p>
                    {turn.needsCheck && (
                      <Button className="self-start" onClick={() => setTurn(null)} size="sm" variant="outline">
                        {words.checked}
                      </Button>
                    )}
                  </>
                )}
              </div>
            )}
            {!online && (
              <p className="text-sm text-muted-foreground" role="status">
                {words.disconnected}
              </p>
            )}
            <Textarea
              aria-label={words.text}
              onChange={event => setDraft(event.target.value)}
              onCompositionEnd={() => {
                composing.current = false
              }}
              onCompositionStart={() => {
                composing.current = true
              }}
              onKeyDown={event => {
                if (event.key !== 'Enter') {
                  return
                }
                event.stopPropagation()
                if (
                  event.shiftKey ||
                  event.nativeEvent.isComposing ||
                  event.nativeEvent.keyCode === 229 ||
                  composing.current
                ) {
                  return
                }
                event.preventDefault()
                if (!event.repeat) {
                  void send()
                }
              }}
              placeholder={words.text}
              readOnly={pending}
              rows={3}
              value={draft}
            />
            <DialogFooter className="items-center gap-2">
              <span className="mr-auto text-xs text-muted-foreground">{tooLong ? words.tooLong : words.hint}</span>
              <Button disabled={disabled} onClick={() => void send()} type="button">
                {words.send}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

function BrowserDesktops() {
  const { locale } = useI18n()
  const words = String(locale).startsWith('zh') ? labels.zh : labels.en
  const [peers, setPeers] = useState<DesktopPeer[]>([])
  const [stale, setStale] = useState(false)
  const [expanded, setExpanded] = useState(false)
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
        const desktops = await listDesktops()
        if (!stopped && revision === generation.current) {
          setPeers(desktops)
          setStale(false)
        }
      } catch (error) {
        if (!stopped && revision === generation.current) {
          setStale(true)
          // Legacy gateways do not implement desktop.chat. Do not poll a missing method.
          if (rpcMethodMissing(error)) {
            window.clearInterval(timer)
            setPeers([])
          }
        }
      } finally {
        polling = false
      }
    }
    const timer = window.setInterval(() => void refresh(), 15_000)
    void refresh()
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [])

  async function remove(peer: DesktopPeer) {
    await removeDesktop(peer.id)
    // An in-flight pre-removal list must not bring back a revoked desktop.
    generation.current += 1
    setPeers(list => list.filter(item => item.id !== peer.id))
    setRemoving(null)
  }

  if (!peers.length && !removing) {
    return null
  }
  return (
    <section aria-label={words.desktops} className="max-h-[42dvh] shrink-0 overflow-y-auto px-1">
      <Button
        aria-expanded={expanded}
        className="w-full justify-start gap-2"
        onClick={() => setExpanded(value => !value)}
        size="sm"
        type="button"
        variant="ghost"
      >
        <Codicon name="device-desktop" />
        {words.desktops}
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">{peers.length}</span>
        <Codicon name={expanded ? 'chevron-down' : 'chevron-right'} />
      </Button>
      {stale && (
        <p className="px-2 text-xs text-destructive" role="status">
          {words.unavailable}
        </p>
      )}
      {peers.map(peer => {
        const name = displayName(peer.name, peer.id, peers)
        const online = !stale && peer.online
        const date = new Date(peer.lastSeen * 1000)
        const time =
          peer.lastSeen > 0 && Number.isFinite(date.getTime())
            ? date.toLocaleString(words === labels.zh ? 'zh-CN' : 'en')
            : words.unknown
        const removeLabel = `${words.remove} · ${name}`
        return (
          <div className="min-w-0 px-2" key={peer.id}>
            {expanded && (
              <>
                <div className="flex items-center gap-1 pt-1 text-xs">
                  <span className="truncate font-medium" dir="auto" title={name}>
                    {name}
                  </span>
                  <span
                    className={
                      online ? 'ml-auto shrink-0 text-(--ui-success)' : 'ml-auto shrink-0 text-muted-foreground'
                    }
                  >
                    {stale ? words.unknown : online ? words.online : words.offline}
                  </span>
                  <Button
                    aria-label={removeLabel}
                    onClick={() => setRemoving(peer)}
                    size="icon-xs"
                    title={words.remove}
                    type="button"
                    variant="ghost"
                  >
                    <Codicon name="trash" />
                  </Button>
                </div>
                <p className="mb-1 text-xs text-muted-foreground">
                  {words.lastSeen} · {time}
                </p>
                {!peer.bots.length && <p className="pb-1 text-xs text-muted-foreground">{words.noBots}</p>}
              </>
            )}
            {peer.bots.map(bot => (
              <DesktopBotRow
                bot={bot}
                id={peer.id}
                key={bot.profile}
                machine={name}
                online={online}
                title={
                  peer.bots.some(other => other.profile !== bot.profile && other.title === bot.title)
                    ? `${bot.title} · ${bot.profile}`
                    : bot.title || bot.profile
                }
                visible={expanded}
                words={words}
              />
            ))}
          </div>
        )
      })}
      {removing && (
        <ConfirmDialog
          cancelLabel={words.cancel}
          confirmLabel={words.confirm}
          description={words.warning}
          destructive
          onClose={() => setRemoving(null)}
          onConfirm={() => remove(removing)}
          open
          title={`${words.remove} · ${displayName(removing.name, removing.id, peers)}`}
        />
      )}
    </section>
  )
}

export function DesktopPeersView() {
  if (!isBrowserBotHost()) {
    return <DesktopSharing />
  }
  if (isRelayedBrowserSecondaryWindow()) {
    return null
  }
  return <BrowserDesktops />
}
