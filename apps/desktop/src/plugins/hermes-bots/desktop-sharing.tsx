import {
  Button,
  Codicon,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useI18n
} from '@hermes/plugin-sdk'
import { useEffect, useState } from 'react'

import { enroll, gateways, localBots, sharingHost, sharingStatus, unshare, watchSharing } from './desktop-share-service'

export function DesktopSharing() {
  const { locale } = useI18n()
  const l = (cn: string, en: string) => (String(locale).startsWith('zh') ? cn : en)
  const [open, setOpen] = useState(false)
  const [info, setInfo] = useState(sharingStatus)
  const [options, setOptions] = useState<Awaited<ReturnType<typeof gateways>>>([])
  const [local, setLocal] = useState<Awaited<ReturnType<typeof localBots>>>()
  const [gateway, setGateway] = useState('')
  const [name, setName] = useState('Desktop')
  const [chosen, setChosen] = useState<string[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const refresh = () => setInfo(sharingStatus())
    refresh()
    return watchSharing(refresh)
  }, [])
  const shared = Boolean(info.bots)
  useEffect(() => {
    if (!open || shared) {
      return
    }
    let current = true
    setChosen([])
    setLocal(undefined)
    setFailed(false)
    void Promise.all([gateways(), localBots()])
      .then(([hosts, machine]) => {
        if (current) {
          setOptions(hosts)
          setGateway(hosts.length === 1 ? hosts[0].id : '')
          setLocal(machine)
        }
      })
      .catch(() => {
        if (current) {
          setFailed(true)
        }
      })
    return () => {
      current = false
    }
  }, [open, shared])

  if (!sharingHost()) {
    return null
  }
  const messages = {
    idle: '',
    connecting: l('正在连接', 'Connecting'),
    online: l('共享中', 'Sharing'),
    offline: l('网关暂时不可用，正在重连。', 'Gateway unavailable. Reconnecting.'),
    changed: l(
      '配对信息已变，请停止共享，核实设备后再授权。',
      'Pairing changed. Stop sharing and verify the devices before pairing again.'
    ),
    removed: l('已从网关移除，自动连接已停止。', 'Removed by the gateway. Reconnection stopped.'),
    unconfirmed: l(
      '未确认结果。请核对网关版本和网页的桌面列表，移除失效记录。',
      'Not confirmed. Check your gateway version and remove any stale entry in the web app.'
    )
  }
  const title = l('共享本机智能体', 'Share desktop bots')
  const selected = options.find(item => item.id === gateway)
  const field = 'my-1 block w-full rounded-md border bg-background px-2 py-1.5 text-sm'
  return (
    <>
      <Button
        className="w-full min-w-0 justify-start gap-2 text-xs"
        onClick={() => setOpen(true)}
        size="sm"
        variant="ghost"
      >
        <Codicon name="device-desktop" />
        <span className="truncate" title={shared ? info.label + ' · ' + messages[info.state] : title}>
          {shared ? title + ' · ' + messages[info.state] : title}
        </span>
      </Button>
      {open && (
        <Dialog onOpenChange={setOpen} open>
          <DialogContent className="max-h-[85dvh] max-w-md overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>
                {l(
                  '仅选择信任的网关。网关整机操作员能看到所选智能体的名称与头像，能发消息、新建对话，智能体可按原有权限使用本机工具。使用默认对话前请在本机打开一次名片。网页显示经共享发送的消息与回复，不读取本机其他聊天记录。停止共享不会撤回已提交的操作。',
                  'Choose a trusted gateway. Its host operators can see the selected names and avatars, send messages and start chats. Bots retain their local tools. Open the default chat on this desktop once before using it. Only shared exchanges are displayed. Stopping will not undo submitted work.'
                )}
              </DialogDescription>
            </DialogHeader>
            {messages[info.state] && (
              <p className="text-sm text-muted-foreground" role="status">
                {messages[info.state]}
              </p>
            )}
            {shared ? (
              <div className="break-words text-sm">
                <strong>
                  {info.name} → {info.label}
                </strong>
                {info.bots?.map(b => (
                  <div key={b.profile}>
                    {b.title} · {b.profile}
                  </div>
                ))}
              </div>
            ) : failed ? (
              <p role="alert">{l('无法读取本机智能体，请检查本机连接。', 'Check the local desktop connection.')}</p>
            ) : !local ? (
              <p>…</p>
            ) : !options.length ? (
              <p>{l('请先在「连接」添加远程网关。', 'Add a remote gateway under Connections first.')}</p>
            ) : (
              <div className="space-y-2 text-sm">
                <label className="block">
                  {l('目标网关', 'Destination gateway')}
                  <select className={field} onChange={e => setGateway(e.target.value)} value={gateway}>
                    <option value="">{l('选择网关', 'Select gateway')}</option>
                    {options.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.label} · {item.id}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  {l('网页显示的设备名', 'Desktop name on web')}
                  <input className={field} maxLength={48} onChange={e => setName(e.target.value)} value={name} />
                </label>
                {local.bots.map(bot => (
                  <label className="flex items-center gap-2" key={bot.profile}>
                    <input
                      checked={chosen.includes(bot.profile)}
                      onChange={e =>
                        setChosen(e.target.checked ? [...chosen, bot.profile] : chosen.filter(id => id !== bot.profile))
                      }
                      type="checkbox"
                    />
                    <span className="break-words">
                      {bot.title} · {bot.profile}
                    </span>
                  </label>
                ))}
              </div>
            )}
            <DialogFooter>
              <Button onClick={() => setOpen(false)} variant="outline">
                {l('关闭', 'Close')}
              </Button>
              {shared ? (
                <Button disabled={info.pending} onClick={() => void unshare()} variant="destructive">
                  {l('停止共享', 'Stop sharing')}
                </Button>
              ) : (
                <Button
                  disabled={info.pending || !name.trim() || !selected || !chosen.length || !local}
                  onClick={() => {
                    if (selected && local) {
                      void enroll({
                        name: name.trim(),
                        gateway,
                        label: selected.label,
                        local: local.local,
                        bots: local.bots.filter(b => chosen.includes(b.profile))
                      })
                    }
                  }}
                >
                  {l('允许共享', 'Allow sharing')}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
