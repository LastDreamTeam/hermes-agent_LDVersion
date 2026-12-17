import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import { menuItemClass, menuItemFocusClass } from '@/components/ui/menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tip } from '@/components/ui/tooltip'
import { isRtlLocale, useI18n } from '@/i18n'
import { ANDROID_DOWNLOAD_URL, RELEASE_NOTES_URL, WINDOWS_DOWNLOAD_URL } from '@/lib/distribution-links'
import { cn } from '@/lib/utils'

import { portalDownloadCopy } from './portal-download-copy'

const clients = [
  { name: 'Windows', format: 'App Installer', icon: 'device-desktop', url: WINDOWS_DOWNLOAD_URL },
  { name: 'Android', format: 'Google Play', icon: 'device-mobile', url: ANDROID_DOWNLOAD_URL }
] as const

const rowClass = cn(menuItemClass, menuItemFocusClass, 'min-h-11 gap-3 text-ds-body hover:bg-ds-row-hover')

export function PortalDownloadMenu({ collapsed, compact }: { collapsed: boolean; compact: boolean }) {
  const { locale, t } = useI18n()
  const copy = portalDownloadCopy(locale)
  const [open, setOpen] = useState(false)
  const rtl = isRtlLocale(locale)
  const close = () => setOpen(false)

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <Tip disabled={!collapsed || open} label={copy.title} placement="left-rail">
        <PopoverTrigger asChild>
          <button aria-label={copy.title} className="portal-nav-row" data-slot="global-nav-download" type="button">
            <span aria-hidden className="portal-nav-row-icon">
              <Codicon name="download" />
            </span>
            <span className="portal-nav-row-label">{copy.title}</span>
            <span aria-hidden className="portal-nav-row-count">
              <Codicon name={rtl ? 'chevron-left' : 'chevron-right'} />
            </span>
          </button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent
        align={compact ? 'start' : 'end'}
        aria-label={copy.title}
        className="z-(--portal-layer-popover) max-h-(--radix-popover-content-available-height) w-72 max-w-[calc(100vw-1rem)] overflow-y-auto"
        side={compact ? 'top' : rtl ? 'left' : 'right'}
        variant="menu"
      >
        <div className="flex items-center justify-between gap-2 ps-2 text-ds-body font-semibold">
          {copy.title}
          <Button aria-label={t.common.close} onClick={close} size="icon-sm" type="button" variant="ghost">
            <Codicon name="close" />
          </Button>
        </div>
        {clients.map(client => (
          <a
            className={rowClass}
            href={client.url}
            key={client.url}
            onClick={close}
            rel="noopener noreferrer"
            target="_blank"
          >
            <span
              aria-hidden
              className="flex size-8 shrink-0 items-center justify-center rounded-ds-floating bg-ds-brand-selected"
            >
              <Codicon name={client.icon} />
            </span>
            <span className="flex-1 font-medium" dir="ltr">
              {client.name}
            </span>
            <span className="text-ds-caption text-ds-text-2" dir="ltr">
              {client.format}
            </span>
            <Codicon name={client.url === ANDROID_DOWNLOAD_URL ? 'link-external' : 'download'} />
          </a>
        ))}
        <div className="mt-1 border-t border-ds-divider pt-1">
          <a className={rowClass} href={RELEASE_NOTES_URL} onClick={close} rel="noopener noreferrer" target="_blank">
            <span className="flex-1">{copy.releases}</span>
            <Codicon name="link-external" />
          </a>
        </div>
      </PopoverContent>
    </Popover>
  )
}
