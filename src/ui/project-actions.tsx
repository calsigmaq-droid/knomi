import { useRef, useState } from 'react'
import { Check, Pencil, Trash2 } from 'lucide-react'
import type { ProjectTarget, Snapshot } from '../bridge.js'
import { Modal, leaf, type Action } from './controls.js'
import { SidebarMenu, type MenuAnchor } from './session-actions.js'
import { useText } from './language.js'

export interface ProjectMenu extends MenuAnchor {
  target: ProjectTarget
}
type Operation = 'rename' | 'delete'
export interface ProjectDialogState {
  target: ProjectTarget
  operation: Operation
  anchor: HTMLButtonElement
}

export function ProjectActionMenu({
  menu,
  running,
  choose,
  close
}: {
  menu: ProjectMenu
  running: boolean
  choose: (op: Operation) => void
  close: () => void
}) {
  const ui = useText()
  return (
    <SidebarMenu menu={menu} label={ui('项目操作')} close={close}>
      <button role="menuitem" onClick={() => choose('rename')}>
        <Pencil />
        {ui('修改项目名称')}
      </button>
      <hr />
      <button
        role="menuitem"
        className="danger-text"
        disabled={running}
        title={running ? ui('项目中有会话正在运行，请结束后再删除') : undefined}
        onClick={() => choose('delete')}
      >
        <Trash2 />
        {ui('删除项目')}
      </button>
    </SidebarMenu>
  )
}

export function ProjectDialog({
  dialog,
  state,
  running,
  notice,
  act,
  close
}: {
  dialog: ProjectDialogState
  state: Snapshot
  running: boolean
  notice: string
  act: Action
  close: () => void
}) {
  const ui = useText(),
    { path, owner } = dialog.target
  const title = state.projectAliases[path] || leaf(path) || path
  const [name, setName] = useState(title),
    [pending, setPending] = useState(false)
  const submitting = useRef(false),
    deleting = dialog.operation === 'delete'
  const ids = state.sessions.filter((c) => c.workspace === path).map((c) => c.id)
  const scheduled = state.schedules.filter((t) => t.workspace === path && t.enabled).length
  const cancel = () => {
    if (!submitting.current) close()
  }
  const submit = async () => {
    if (submitting.current || (deleting ? running : !name.trim())) return
    submitting.current = true
    setPending(true)
    try {
      const target = { owner, path }
      if (
        await act(
          deleting
            ? { type: 'deleteProject', target, confirmed: true, sessionIds: ids }
            : { type: 'renameProject', target, name }
        )
      )
        close()
    } finally {
      submitting.current = false
      setPending(false)
    }
  }
  const cancelButton = (
    <button type="button" className="secondary" autoFocus={deleting} disabled={pending} onClick={cancel}>
      {ui('取消')}
    </button>
  )
  return (
    <Modal title={ui(deleting ? '删除项目' : '修改项目名称')} close={cancel}>
      <p className="path project-target-path">{path}</p>
      {deleting ? (
        <>
          <p className="chat-warning">
            {ui('删除侧栏项目「{name}」及当前账号下关联的 {count} 个会话？', {
              name: title,
              count: ids.length
            })}
          </p>
          <p className="field-note">{ui('工程目录、项目图谱和记忆会保留。')}</p>
          {scheduled > 0 && (
            <p className="field-note">
              {ui('此项目有 {count} 个已启用的定时任务，后续运行会创建新的会话。', { count: scheduled })}
            </p>
          )}
          <footer>
            {cancelButton}
            <button
              type="button"
              className="primary danger-button"
              disabled={pending || running}
              onClick={() => void submit()}
            >
              <Trash2 />
              {ui('确认删除项目')}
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
          <label>
            {ui('侧栏显示名称')}
            <input
              autoFocus
              required
              value={name}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <footer>
            {cancelButton}
            <button type="submit" className="primary" disabled={pending || !name.trim()}>
              <Check />
              {ui('保存名称')}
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
