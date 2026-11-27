import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, Circle, Download, Ellipsis, FileText, Pencil, Pin, Share2, Trash2 } from 'lucide-react'
import type { SessionTarget, Snapshot } from '../bridge.js'
import { IconButton, Modal, type Action } from './controls.js'
import { useText } from './language.js'

type Chat = Snapshot['sessions'][number]
type Operation = 'share' | 'rename' | 'delete'
export interface MenuAnchor {
  anchor: HTMLButtonElement
  keyboard: boolean
}
export interface RowMenu extends MenuAnchor {
  target: SessionTarget
}
export interface ChatDialog {
  target: SessionTarget
  operation: Operation
  anchor: HTMLButtonElement
}

export function SessionRow({
  chat,
  owner,
  selected,
  busy,
  project,
  expandedId,
  act,
  openMenu
}: {
  chat: Chat
  owner: string
  selected: boolean
  busy: boolean
  project: boolean
  expandedId?: string
  act: Action
  openMenu: (menu: RowMenu) => void
}) {
  const ui = useText(),
    trigger = useId(),
    expanded = expandedId === trigger
  const show = (anchor: HTMLButtonElement, keyboard: boolean) =>
    openMenu({ target: { owner, id: chat.id }, anchor, keyboard })
  return (
    <div
      className={[
        'session-row',
        project && 'project-session',
        selected && 'selected',
        expanded && 'menu-open'
      ]
        .filter(Boolean)
        .join(' ')}
      data-session-id={chat.id}
    >
      <button
        type="button"
        className="session-link"
        title={chat.title}
        aria-current={selected ? 'page' : undefined}
        disabled={busy}
        onClick={() => void act({ type: 'open', id: chat.id })}
      >
        {!project && <Circle size={6} />}
        <span>{chat.title}</span>
      </button>
      <IconButton
        label={ui(chat.pinned ? '取消置顶' : '置顶会话')}
        aria-pressed={!!chat.pinned}
        disabled={busy}
        onClick={() => void act({ type: 'pin', id: chat.id })}
      >
        <Pin size={13} />
      </IconButton>
      <MoreActions trigger={trigger} expanded={expanded} label={ui('更多会话操作')} show={show} />
    </div>
  )
}

export function MoreActions({
  trigger,
  expanded,
  label,
  show
}: {
  trigger: string
  expanded: boolean
  label: string
  show: (button: HTMLButtonElement, keyboard: boolean) => void
}) {
  return (
    <IconButton
      id={trigger}
      label={label}
      aria-haspopup="menu"
      aria-expanded={expanded}
      aria-controls={expanded ? trigger + '-menu' : undefined}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') show(e.currentTarget, false)
      }}
      onClick={(e) => show(e.currentTarget, e.detail === 0)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault()
          show(e.currentTarget, true)
        }
      }}
    >
      <Ellipsis size={16} />
    </IconButton>
  )
}

export function SidebarMenu({
  menu,
  label,
  close,
  children
}: {
  menu: MenuAnchor
  label: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { anchor, keyboard } = menu
  useLayoutEffect(() => {
    const el = ref.current!
    const place = () => {
      if (!anchor.isConnected) {
        close()
        return
      }
      const r = anchor.getBoundingClientRect()
      el.style.left = Math.max(6, Math.min(r.right - el.offsetWidth, innerWidth - el.offsetWidth - 6)) + 'px'
      const below = r.bottom + el.offsetHeight <= innerHeight - 6
      el.style.top = Math.max(6, below ? r.bottom : r.top - el.offsetHeight) + 'px'
    }
    place()
    if (keyboard) el.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor, keyboard, close])
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const inside = (target: EventTarget | null) =>
      target instanceof Node && (anchor.contains(target) || ref.current?.contains(target))
    const clear = () => {
      clearTimeout(timer)
      timer = undefined
    }
    const leave = () => {
      if (timer === undefined && !ref.current?.contains(document.activeElement))
        timer = setTimeout(close, 180)
    }
    const hover = (e: PointerEvent) => {
      if (inside(e.target)) clear()
      else leave()
    }
    const out = (e: PointerEvent) => {
      if (!e.relatedTarget) leave()
    }
    const outside = (e: Event) => {
      if (!inside(e.target)) close()
    }
    const scroll = (e: Event) => {
      if (e.target instanceof Node && e.target.contains(anchor)) close()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
        anchor.focus({ preventScroll: true })
      }
    }
    document.addEventListener('pointerover', hover)
    document.addEventListener('pointerout', out)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('scroll', scroll, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      clear()
      document.removeEventListener('pointerover', hover)
      document.removeEventListener('pointerout', out)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('scroll', scroll, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [anchor, close])
  return createPortal(
    <div
      ref={ref}
      id={anchor.id + '-menu'}
      role="menu"
      aria-label={label}
      className="chat-menu"
      onKeyDown={(e) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
        e.preventDefault()
        const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
        const index = items.indexOf(document.activeElement as HTMLButtonElement)
        const next =
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? items.length - 1
              : (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
        items[next]?.focus()
      }}
    >
      {children}
    </div>,
    document.body
  )
}

export function SessionMenu({
  menu,
  running,
  close,
  choose
}: {
  menu: RowMenu
  running: boolean
  close: () => void
  choose: (op: Operation) => void
}) {
  const ui = useText()
  return (
    <SidebarMenu menu={menu} label={ui('会话操作')} close={close}>
      <button role="menuitem" onClick={() => choose('share')}>
        <Share2 />
        {ui('分享会话')}
      </button>
      <button role="menuitem" onClick={() => choose('rename')}>
        <Pencil />
        {ui('修改名称')}
      </button>
      <hr />
      <button
        role="menuitem"
        className="danger-text"
        disabled={running}
        title={running ? ui('此会话仍在运行，请结束后再删除') : undefined}
        onClick={() => choose('delete')}
      >
        <Trash2 />
        {ui('删除聊天')}
      </button>
    </SidebarMenu>
  )
}

export function SessionDialog({
  dialog,
  chat,
  running,
  notice,
  act,
  close
}: {
  dialog: ChatDialog
  chat: Chat
  running: boolean
  notice: string
  act: Action
  close: () => void
}) {
  const ui = useText(),
    [name, setName] = useState(chat.title),
    [pending, setPending] = useState(false)
  const inFlight = useRef(false)
  const operation = dialog.operation
  const title = { share: '分享会话', rename: '修改名称', delete: '删除聊天' }[operation]
  const cancel = () => {
    if (!inFlight.current) close()
  }
  async function submit() {
    if (inFlight.current || (operation === 'rename' && !name.trim()) || (operation === 'delete' && running))
      return
    inFlight.current = true
    setPending(true)
    try {
      const target = dialog.target
      const ok =
        operation === 'share'
          ? await act({ type: 'shareSession', target })
          : operation === 'rename'
            ? await act({ type: 'renameSession', target, title: name })
            : await act({ type: 'deleteSession', target, confirmed: true })
      if (ok) close()
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }
  const cancelButton = (
    <button
      type="button"
      className="secondary"
      disabled={pending}
      autoFocus={operation === 'delete'}
      onClick={cancel}
    >
      {ui('取消')}
    </button>
  )
  return (
    <Modal title={ui(title)} close={cancel}>
      {operation === 'delete' ? (
        <>
          <p className="chat-warning">{ui('确认删除「{title}」及其聊天记录？', { title: chat.title })}</p>
          <footer>
            {cancelButton}
            <button
              type="button"
              className="primary danger-button"
              disabled={pending || running}
              onClick={() => void submit()}
            >
              <Trash2 />
              {ui('确认删除')}
            </button>
          </footer>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          {operation === 'share' ? (
            <>
              <p className="share-title">{chat.title}</p>
              <fieldset className="share-formats">
                <legend>{ui('分享方式')}</legend>
                <label>
                  <input type="radio" name="share-format" value="md" defaultChecked />
                  <FileText size={16} />
                  Markdown (.md)
                </label>
              </fieldset>
              {running && <p className="muted">{ui('分享文件包含已保存的消息。')}</p>}
            </>
          ) : (
            <label>
              {ui('会话名称')}
              <input
                autoFocus
                required
                value={name}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          <footer>
            {cancelButton}
            <button
              type="submit"
              className="primary"
              disabled={pending || (operation === 'rename' && !name.trim())}
            >
              {operation === 'share' ? (
                <>
                  <Download />
                  {ui('保存 Markdown')}
                </>
              ) : (
                <>
                  <Check />
                  {ui('保存名称')}
                </>
              )}
            </button>
          </footer>
        </form>
      )}
      {notice && (
        <p className="panel-notice" role="status">
          {notice}
        </p>
      )}
    </Modal>
  )
}
