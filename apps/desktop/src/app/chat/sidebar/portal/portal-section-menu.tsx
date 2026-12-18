import { useStore } from '@nanostores/react'
import { type ReactNode, useState } from 'react'

import { Codicon } from '@/components/ui/codicon'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { $lastRoster } from '@/plugins/hermes-bots/data'
import { useBots } from '@/plugins/hermes-bots/i18n'
import {
  $botSections,
  deleteBotSection,
  moveBotSection,
  renameBotSection
} from '@/plugins/hermes-bots/user-sections'
import { SectionNameDialog } from '@/plugins/hermes-bots/user-sections-ui'
import { notify } from '@/store/notifications'

export interface PortalSectionEditor {
  canMove: (id: string, delta: -1 | 1) => boolean
  dialog: ReactNode
  moveSection: (id: string, delta: -1 | 1) => void
  openRename: (id: string, name: string) => void
  removeSection: (id: string, fallbackName?: string) => void
}

/** Shared rename / reorder / delete actions for user-created agent sections in Portal views.
 *  Reuses the native `user-sections.ts` store, `SectionNameDialog`, and Undo notification flow. */
export function usePortalSectionEditor(): PortalSectionEditor {
  const b = useBots()
  const roster = useStore($lastRoster)
  const sections = useStore($botSections)
  const [renaming, setRenaming] = useState<null | { id: string; name: string }>(null)

  const canMove = (id: string, delta: -1 | 1) => {
    const index = sections.findIndex(section => section.id === id)

    if (index === -1) {
      return false
    }

    const next = index + delta

    return next >= 0 && next < sections.length
  }

  const removeSection = (id: string, fallbackName = '') => {
    const name = sections.find(section => section.id === id)?.name || fallbackName
    const { members, undo } = deleteBotSection(id, roster)

    notify({
      action: { label: b.sections.undo, onClick: undo },
      durationMs: 8_000,
      kind: 'info',
      message: b.sections.deleted(name, members.length)
    })
  }

  const dialog = (
    <SectionNameDialog
      initialName={renaming?.name ?? ''}
      mode="rename"
      onOpenChange={open => !open && setRenaming(null)}
      onSubmit={name => {
        if (renaming) {
          renameBotSection(renaming.id, name, roster)
        }
      }}
      open={renaming !== null}
    />
  )

  return {
    canMove,
    dialog,
    moveSection: (id, delta) => moveBotSection(id, delta),
    openRename: (id, name) => setRenaming({ id, name }),
    removeSection
  }
}

interface PortalSectionMenuProps {
  className?: string
  editor: PortalSectionEditor
  name: string
  sectionId: string
}

/** Trailing ellipsis button exposing rename / reorder / delete for a user section header. */
export function PortalSectionMenuButton({ className, editor, name, sectionId }: PortalSectionMenuProps) {
  const b = useBots()
  const { t } = useI18n()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={b.sections.options(name)}
          className={cn(
            'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-(--portal-radius-surface) text-(--ui-text-tertiary) opacity-70 transition hover:bg-(--ui-control-active-background) hover:text-foreground hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100',
            className
          )}
          onClick={event => event.stopPropagation()}
          type="button"
        >
          <Codicon name="ellipsis" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => editor.openRename(sectionId, name)}>
          <Codicon className="mr-1.5" name="edit" />
          {b.sections.rename}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!editor.canMove(sectionId, -1)} onSelect={() => editor.moveSection(sectionId, -1)}>
          <Codicon className="mr-1.5" name="arrow-up" />
          {b.sections.moveUp}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!editor.canMove(sectionId, 1)} onSelect={() => editor.moveSection(sectionId, 1)}>
          <Codicon className="mr-1.5" name="arrow-down" />
          {b.sections.moveDown}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => editor.removeSection(sectionId, name)} variant="destructive">
          <Codicon className="mr-1.5" name="trash" />
          {t.common.delete}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Right-click context menu mirror of `PortalSectionMenuButton` on a user section heading. */
export function PortalSectionContextMenu({
  children,
  editor,
  name,
  sectionId,
  wrap = false
}: PortalSectionMenuProps & { children: ReactNode; wrap?: boolean }) {
  const b = useBots()
  const { t } = useI18n()

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        {wrap ? (
          <div data-section-id={sectionId} data-slot="portal-section-heading">
            {children}
          </div>
        ) : (
          children
        )}
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => editor.openRename(sectionId, name)}>
          <Codicon className="mr-1.5" name="edit" />
          {b.sections.rename}
        </ContextMenuItem>
        <ContextMenuItem disabled={!editor.canMove(sectionId, -1)} onSelect={() => editor.moveSection(sectionId, -1)}>
          <Codicon className="mr-1.5" name="arrow-up" />
          {b.sections.moveUp}
        </ContextMenuItem>
        <ContextMenuItem disabled={!editor.canMove(sectionId, 1)} onSelect={() => editor.moveSection(sectionId, 1)}>
          <Codicon className="mr-1.5" name="arrow-down" />
          {b.sections.moveDown}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => editor.removeSection(sectionId, name)} variant="destructive">
          <Codicon className="mr-1.5" name="trash" />
          {t.common.delete}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
