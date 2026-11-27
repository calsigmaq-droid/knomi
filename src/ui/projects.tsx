import { useId, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Folder, FolderOpen, Plus, SquarePen } from 'lucide-react'
import type { Snapshot } from '../bridge.js'
import { IconButton, leaf, type Action } from './controls.js'
import { useText } from './language.js'
import { MoreActions } from './session-actions.js'
import type { ProjectMenu } from './project-actions.js'

function parentCaption(path: string, paths: string[], label: (path: string) => string) {
  const matches = paths.filter((p) => p !== path && label(p) === label(path))
  const sameLeaf = matches.every((p) => leaf(p) === leaf(path))
  const split = (p: string) => {
    const parts = p.split(/[\\/]/).filter(Boolean)
    return sameLeaf ? parts.slice(0, -1) : parts
  }
  const parts = split(path),
    others = matches.map(split)
  if (!others.length) return ''
  for (let count = 1; count <= parts.length; count++) {
    const suffix = parts.slice(-count).join('/')
    if (!others.some((p) => p.slice(-count).join('/') === suffix)) return suffix
  }
  return path
}
export function ProjectList({
  state,
  act,
  newChat,
  renderSession,
  openMenu,
  expandedMenuId
}: {
  state: Snapshot
  act: Action
  newChat: (path?: string) => void
  renderSession: (chat: Snapshot['sessions'][number]) => ReactNode
  openMenu: (menu: ProjectMenu) => void
  expandedMenuId?: string
}) {
  const ui = useText(),
    [open, setOpen] = useState(true),
    [more, setMore] = useState<string[]>([])
  const groups = new Map<string, Snapshot['sessions']>()
  const label = (path: string) => state.projectAliases[path] || leaf(path) || path
  for (const path of state.projects) groups.set(path, [])
  for (const s of state.sessions) groups.get(s.workspace)?.push(s)
  return (
    <section className="project-list" aria-label={ui('项目')}>
      <div className="project-heading">
        <button className="group-label" aria-expanded={open} onClick={() => setOpen(!open)}>
          {ui('项目')}
          {open ? <ChevronDown /> : <ChevronRight />}
        </button>
        <IconButton label={ui('添加项目')} disabled={state.busy} onClick={() => newChat()}>
          <Plus size={14} />
        </IconButton>
      </div>
      {open &&
        (!state.projects.length ? (
          <p className="empty-history">{ui('暂无项目')}</p>
        ) : (
          Array.from(groups, ([path, rows]) => {
            const expanded = !state.foldedProjects.includes(path),
              name = label(path),
              all = more.includes(path),
              caption = parentCaption(path, state.projects, label)
            return (
              <div key={path} className="project-group" data-project-path={path}>
                <div className="project-line">
                  <button
                    title={path}
                    aria-expanded={expanded}
                    onClick={() => void act({ type: 'foldProject', path })}
                  >
                    {expanded ? <FolderOpen size={16} /> : <Folder size={16} />}
                    <span>
                      {name}
                      {caption && <small>{caption}</small>}
                    </span>
                  </button>
                  <IconButton
                    label={ui('项目内新建对话') + ' · ' + name}
                    disabled={state.busy}
                    onClick={() => newChat(path)}
                  >
                    <SquarePen size={13} />
                  </IconButton>
                  <ProjectMore
                    owner={state.profile.id}
                    path={path}
                    expandedId={expandedMenuId}
                    open={openMenu}
                  />
                </div>
                {expanded && (
                  <div className="project-chats">
                    {(all ? rows : rows.slice(0, 5)).map(renderSession)}
                    {!rows.length && <small>{ui('暂无项目会话')}</small>}
                    {rows.length > 5 && (
                      <button
                        className="project-more"
                        onClick={() => setMore(all ? more.filter((p) => p !== path) : [...more, path])}
                      >
                        {ui(all ? '收起显示' : '展开显示')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })
        ))}
    </section>
  )
}

function ProjectMore({
  owner,
  path,
  expandedId,
  open
}: {
  owner: string
  path: string
  expandedId?: string
  open: (menu: ProjectMenu) => void
}) {
  const id = useId(),
    ui = useText()
  return (
    <MoreActions
      trigger={id}
      expanded={expandedId === id}
      label={ui('更多项目操作')}
      show={(anchor, keyboard) => open({ target: { owner, path }, anchor, keyboard })}
    />
  )
}
