import {
  atom,
  Button,
  Codicon,
  host,
  Streamdown,
  Textarea,
  useActiveComposerClaim,
  useI18n,
  useValue
} from '@hermes/plugin-sdk'
import { useEffect, useMemo, useRef } from 'react'

import {
  $desktopChannels,
  canSubmit,
  type Channel,
  type Chat,
  patchChat,
  submitDesktopChat
} from './desktop-chat-store'
import { ROOM_COMPOSER_INPUT_CLASS, RoomComposer, RoomMessage } from './group-room-ui'
import { bumpBotOpenGeneration, ID } from './shared'

export function useDesktopWords() {
  const { locale } = useI18n()
  const zh = String(locale).startsWith('zh')
  return (cn: string, en: string) => (zh ? cn : en)
}

export function DesktopAvatar({ bot, card = false }: { bot: Channel['bot']; card?: boolean }) {
  const size = card ? 'portal-agent-avatar size-8' : 'size-7'
  if (
    bot.avatar &&
    bot.avatar.length <= 32768 &&
    /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(bot.avatar)
  ) {
    return <img alt="" className={size + ' shrink-0 rounded-full object-cover'} src={bot.avatar} />
  }
  return (
    <span
      aria-hidden
      className={
        size +
        ' inline-flex shrink-0 items-center justify-center rounded-full bg-accent text-sm font-medium text-accent-foreground'
      }
    >
      {Array.from(bot.title)[0]?.toUpperCase()}
    </span>
  )
}

export function chatLabel(chat: Chat, fallback: string) {
  return (chat.messages[0]?.text || chat.pending?.text || chat.draft || fallback).split('\n')[0].slice(0, 60)
}

function workspaceKey(c: Channel, thread: string) {
  return ID + ':shared:' + c.device + ':' + c.bot.profile + ':' + (thread || 'bot')
}

const panes = new Map<string, { key: string; close: () => void }>()

export function dismissMissingDesktops() {
  for (const pane of panes.values()) {
    if (!$desktopChannels.get()[pane.key]) {
      pane.close()
    }
  }
}

export function useActiveDesktop(c: Channel, thread: string) {
  const id = 'plugin-workspace:' + workspaceKey(c, thread)
  const visible = useMemo(() => host.paneVisibility?.(id) ?? atom(false), [id])
  return useValue(visible)
}

// The same workspace tab host used by native rooms. A peer is never cast to a gateway
// connection: doing so could let unrelated actions fall through to this server's default bot.
export function openDesktopChat(c: Channel, thread = '') {
  const id = workspaceKey(c, thread)
  bumpBotOpenGeneration()
  const existing = panes.get(id)
  if (existing?.key === c.key) {
    host.revealPane('plugin-workspace:' + id)
    return
  }
  existing?.close()
  const chats = $desktopChannels.get()[c.key]?.chats ?? c.chats
  const number = chats.length - chats.findIndex(row => row.thread === thread)
  const side = thread ? ' · #' + number : ''
  const close = host.openWorkspace(id, {
    approvalScope: 'per-profile',
    title: c.bot.title + side + ' · ' + c.machine,
    minWidth: '20rem',
    render: () => <DesktopWorkspace channelKey={c.key} thread={thread} />,
    onClose: () => {
      panes.delete(id)
    }
  })
  panes.set(id, { key: c.key, close })
}

export function DesktopWorkspace({ channelKey, thread }: { channelKey: string; thread: string }) {
  const c = useValue($desktopChannels)[channelKey]
  const chat = c?.chats.find(row => row.thread === thread)
  const l = useDesktopWords()
  if (!chat) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        {l('此桌面已停止共享。', 'This desktop is no longer shared.')}
      </p>
    )
  }
  return <Conversation c={c} chat={chat} />
}

// Never turn a remote response into a local MEDIA directive or load a tracking image.
const markdown = { img: () => null }

function Conversation({ c, chat }: { c: Channel; chat: Chat }) {
  const l = useDesktopWords()
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const composing = useRef(false)
  const visible = useActiveDesktop(c, chat.thread)
  const { draft, thread, pending } = chat
  const editable = !pending
  const denied = !c.online || (!!thread && c.version < 2)
  const oversize = draft.length > 8000 && Array.from(draft.trim()).length > 8000
  const patch = (change: Partial<Chat>) => patchChat(c.key, thread, change)
  const write = (text: string) => {
    if (!editable) {
      return false
    }
    patch({ draft: text })
    return true
  }
  useActiveComposerClaim(root, {
    target: workspaceKey(c, thread),
    escape: true,
    focus: char => {
      if (char) {
        write(draft + char)
      }
      input.current?.focus()
    },
    draft: { read: () => draft, write },
    insert: text => write(draft + text)
  })
  useEffect(() => {
    const el = scroll.current
    if (visible && follow.current && el) {
      el.scrollTop = el.scrollHeight
    }
  }, [visible, pending, chat.messages, chat.error])
  const send = () => {
    if (!composing.current && canSubmit(c, chat)) {
      follow.current = true
      submitDesktopChat(c.key, thread)
    }
  }
  const note = !c.online
    ? l('电脑离线，草稿会保留。', 'Desktop offline. Draft retained.')
    : denied
      ? l('需更新桌面端才能继续此对话。', 'Update Desktop to continue this chat.')
      : oversize
        ? l('消息最多 8,000 字。', 'Limit 8,000 characters.')
        : draft.trimStart().startsWith('/')
          ? l('共享聊天暂不支持斜杠命令。', 'Slash commands are unavailable here.')
          : !pending && c.chats.some(row => row.pending)
            ? l('此智能体正在回复另一条对话。', 'This agent is replying to another chat.')
            : ''
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col bg-background" data-desktop-chat="" ref={root}>
      <header className="flex min-w-0 shrink-0 items-center gap-2 border-b px-4 py-2">
        <DesktopAvatar bot={c.bot} />
        <span className="truncate text-sm font-semibold">{c.bot.title}</span>
        <span className="truncate text-xs text-muted-foreground">{c.machine}</span>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          {thread ? chatLabel(chat, l('新建对话', 'New chat')).slice(0, 18) : l('默认对话', 'Bot Chat')}
        </span>
      </header>
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={e => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96
        }}
        ref={scroll}
      >
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 py-3" role="log">
          {!chat.messages.length && !pending && (
            <div className="m-auto flex max-w-sm flex-col items-center gap-3 text-center text-muted-foreground">
              <DesktopAvatar bot={c.bot} card />
              <strong className="text-base text-foreground">{c.bot.title}</strong>
              <p className="text-sm">
                {thread
                  ? l(
                      '发送第一条消息后，在这台电脑上新建独立对话。',
                      'The first message starts a separate chat on this desktop.'
                    )
                  : l(
                      '继续本机默认对话。这里只显示当前网页标签中收发的消息。',
                      'Continue the desktop’s Bot Chat. Only messages exchanged in this tab are shown.'
                    )}
              </p>
            </div>
          )}
          {chat.messages.map(m => (
            <div key={m.at}>
              <RoomMessage isUser timestampMs={m.at}>
                <div className="whitespace-pre-wrap">{m.text}</div>
              </RoomMessage>
              <RoomMessage author={c.bot.title} avatar={<DesktopAvatar bot={c.bot} />}>
                <Streamdown components={markdown} mode="static">
                  {m.answer}
                </Streamdown>
              </RoomMessage>
            </div>
          ))}
          {pending && (
            <>
              <RoomMessage isUser timestampMs={pending.at}>
                <div className="whitespace-pre-wrap">{pending.text}</div>
              </RoomMessage>
              <RoomMessage author={c.bot.title} avatar={<DesktopAvatar bot={c.bot} />}>
                {pending.partial ? (
                  <Streamdown components={markdown}>{pending.partial}</Streamdown>
                ) : (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                    <Codicon className="animate-spin" name="loading" />
                    {l('等待桌面回复…', 'Waiting for the desktop…')}
                  </div>
                )}
              </RoomMessage>
            </>
          )}
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl shrink-0 px-4">
        {chat.error && (
          <div className="flex flex-wrap items-center gap-2 py-1 text-sm text-destructive" role="alert">
            {chat.error}
            {chat.needsCheck && (
              <>
                <span>{l('请先在本机核对，避免重复执行。', 'Check on the desktop before sending again.')}</span>
                <Button onClick={() => patch({ error: undefined, needsCheck: false })} size="sm" variant="outline">
                  {l('已在本机核对', 'I checked the desktop')}
                </Button>
              </>
            )}
          </div>
        )}
        <RoomComposer
          canSend={canSubmit(c, chat)}
          onSubmit={send}
          sendLabel={l('发送', 'Send')}
          status={
            note ? (
              <div className="pb-1 text-xs text-muted-foreground" role="status">
                {note}
              </div>
            ) : null
          }
        >
          <Textarea
            aria-label={l('输入消息', 'Message')}
            className={ROOM_COMPOSER_INPUT_CLASS + ' max-h-[28dvh] w-full resize-none overflow-y-auto'}
            onChange={e => write(e.target.value)}
            onCompositionEnd={() => {
              composing.current = false
            }}
            onCompositionStart={() => {
              composing.current = true
            }}
            onKeyDown={e => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                !composing.current &&
                e.keyCode !== 229
              ) {
                e.preventDefault()
                e.stopPropagation()
                if (!e.repeat) {
                  send()
                }
              }
            }}
            placeholder={l('向 ' + c.bot.title + ' 提问', 'Message ' + c.bot.title)}
            readOnly={!editable}
            ref={input}
            rows={1}
            value={draft}
          />
        </RoomComposer>
      </div>
    </div>
  )
}
