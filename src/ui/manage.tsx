import {LanguageContext,useText} from './language.js'
import {useContext} from 'react'
import {appMessage} from '../locale.js'
import { useState } from 'react'
import {
  BookOpen,
  CalendarClock,
  Check,
  ChevronRight,
  Clock,
  FileText,
  Layers,
  LockKeyhole,
  Pause,
  Play,
  Plus,
  Settings2,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import type { Schedule, ScheduleInput, Skill } from '../features.js'
import { permissionNames } from '../features.js'
import type { Snapshot } from '../bridge.js'
import { IconButton, Modal, leaf } from './controls.js'
import type { Action } from './controls.js'
export function SkillsPage({
  state,
  act,
  useSkill
}: {
  state: Snapshot
  act: Action
  useSkill: (s: Skill) => void
}) {
  const ui=useText()

  const language=useContext(LanguageContext)
  const [detail, setDetail] = useState<Skill>()
  return (
    <section className="manage-page">
      <header className="spread page-heading">
        <h1>Skills</h1>
        <button className="primary" onClick={() => void act({ type: 'installSkill' })}>
          <Upload />{ui(" 导入 Markdown ")}</button>
      </header>
      <div className="page-tabs">
        <span>{ui(" 已安装 ")}<b>{state.skills.length}</b>
        </span>
        <button disabled title={ui("线上市场尚未开放")}>
          <LockKeyhole />{ui(" Skill 市场 ")}</button>
      </div>
      <div className="skill-grid">
        {state.skills.map((s) => (
          <article className="skill-card" key={s.id}>
            <div className="spread">
              <span className="feature-icon">
                <Layers />
              </span>
              <small>{s.builtin ? ui("内置") : ui("已导入")}</small>
            </div>
            <button className="title-button" onClick={() => setDetail(s)}>
              {s.builtin ? ui("梳理项目结构") : s.name}
            </button>
            <p>{language==='en'&&s.english?s.english.description:s.description}</p>
            <footer>
              <button className="text-button" onClick={() => setDetail(s)}>
                <BookOpen />{ui(" 查看内容 ")}</button>
              <div className="spacer" />
              {!s.builtin && (
                <IconButton
                  label={ui("卸载 ") + s.name}
                  onClick={() => void act({ type: 'removeSkill', id: s.id })}
                >
                  <Trash2 />
                </IconButton>
              )}
              <button className="secondary" onClick={() => useSkill(s)}>{ui(" 用于对话 ")}<ChevronRight />
              </button>
            </footer>
          </article>
        ))}
      </div>
      {detail && (
        <Modal title={detail.name} close={() => setDetail(undefined)}>
          <div className="prose skill-body">
            <ReactMarkdown skipHtml>{language==='en'&&detail.english?detail.english.body:detail.body}</ReactMarkdown>
          </div>
        </Modal>
      )}
    </section>
  )
}
const frequencies = { once: '仅一次', daily: '每天', weekly: '每周', interval: '按间隔' }
const inputDate = (t: number) =>
  new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 16)
function TaskForm({
  state,
  task,
  act,
  close
}: {
  state: Snapshot
  task?: Schedule
  act: Action
  close: () => void
}) {
  const ui=useText()

  const [form, set] = useState<ScheduleInput>(
    task ?? {
      name: '',
      prompt: '',
      frequency: 'daily',
      next: Date.now() + 3600000,
      minutes: 60,
      model: state.model,
      permission: 'ask',
      skill: ''
    }
  )
  const update = <K extends keyof ScheduleInput>(k: K, v: ScheduleInput[K]) => set({ ...form, [k]: v })
  return (
    <Modal title={task ? ui("编辑定时任务") : ui("新建定时任务")} close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (await act({ type: 'saveSchedule', task: form, id: task?.id })) close()
        }}
      >
        <label>{ui(" 任务名称 ")}<input
            required
            maxLength={100}
            value={form.name}
            onChange={(e) => update('name', e.target.value)}
          />
        </label>
        <label>{ui(" 任务内容 ")}<textarea
            required
            rows={3}
            maxLength={32000}
            value={form.prompt}
            onChange={(e) => update('prompt', e.target.value)}
          />
        </label>
        <div className="fields">
          <label>{ui(" 频率 ")}<select
              value={form.frequency}
              onChange={(e) => update('frequency', e.target.value as ScheduleInput['frequency'])}
            >
              {Object.entries(frequencies).map(([id, name]) => (
                <option key={id} value={id}>
                  {ui(name)}
                </option>
              ))}
            </select>
          </label>
          <label>{ui(" 下次运行 ")}<input
              type="datetime-local"
              required
              value={Number.isFinite(form.next) ? inputDate(form.next) : ''}
              onChange={(e) => update('next', new Date(e.target.value).getTime())}
            />
          </label>
        </div>
        {form.frequency === 'interval' && (
          <label>{ui(" 间隔（分钟） ")}<input
              type="number"
              required
              min={1}
              value={form.minutes}
              onChange={(e) => update('minutes', Number(e.target.value))}
            />
          </label>
        )}
        <div className="fields">
          <label>{ui(" 模型 ")}<select value={form.model} onChange={(e) => update('model', e.target.value)}>
              <option value="demo">{ui("本地演示")}</option>
              {state.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.model}
                </option>
              ))}
            </select>
          </label>
          <label>{ui(" 授权 ")}<select
              value={form.permission}
              onChange={(e) => update('permission', e.target.value as ScheduleInput['permission'])}
            >
              {Object.entries(permissionNames).map(([id, name]) => (
                <option key={id} value={id}>
                  {ui(name)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Skill
          <select value={form.skill ?? ''} onChange={(e) => update('skill', e.target.value)}>
            <option value="">{ui("无")}</option>
            {state.skills.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <p className="muted">{ui("工作区 · ")}{(task?.workspace ?? state.workspace) || ui("未绑定")}</p>
        <footer>
          <button className="primary">
            <Check />{ui(" 保存任务 ")}</button>
        </footer>
      </form>
    </Modal>
  )
}
export function TasksPage({
  state,
  act,
  open
}: {
  state: Snapshot
  act: Action
  open: (id: string) => void
}) {
  const ui=useText()

  const language=useContext(LanguageContext)
  const [edit, setEdit] = useState<Schedule | 'new'>()
  return (
    <section className="manage-page">
      <header className="spread page-heading">
        <h1>{ui("定时任务")}</h1>
        <button className="primary" onClick={() => setEdit('new')}>
          <Plus />{ui(" 新建任务 ")}</button>
      </header>
      <div className="page-tabs">
        <span>{ui(" 本机任务 ")}<b>{state.schedules.length}</b>
        </span>
      </div>
      {!state.schedules.length ? (
        <div className="page-empty">
          <CalendarClock />
          <h3>{ui("暂无定时任务")}</h3>
        </div>
      ) : (
        <div className="task-list">
          {state.schedules.map((t) => (
            <article key={t.id} className="task-row">
              <span className="feature-icon">
                <Clock />
              </span>
              <div className="task-info">
                <b>{t.name}</b>
                <p>
                  {ui(frequencies[t.frequency])} · {t.enabled ? new Date(t.next).toLocaleString(language) : ui("已停用")} ·{' '}
                  {leaf(t.workspace) || ui("无工作区")}
                </p>
                <small>{appMessage(language,t.status)}</small>
                {t.session && (
                  <button className="text-button" onClick={() => open(t.session)}>
                    <FileText />{ui(" 查看结果 ")}</button>
                )}
              </div>
              <div className="task-ops">
                <IconButton
                  label={ui("立即运行")}
                  disabled={t.status === '运行中'}
                  onClick={() => void act({ type: 'schedule', id: t.id, action: 'run' })}
                >
                  <Play />
                </IconButton>
                <IconButton
                  label={t.enabled ? ui("暂停任务") : ui("启用任务")}
                  disabled={t.status === '运行中'}
                  onClick={() => void act({ type: 'schedule', id: t.id, action: 'toggle' })}
                >
                  {t.enabled ? <Pause /> : <Check />}
                </IconButton>
                <IconButton label={ui("编辑任务")} disabled={t.status === '运行中'} onClick={() => setEdit(t)}>
                  <Settings2 />
                </IconButton>
                <IconButton
                  label={ui("删除任务")}
                  disabled={t.status === '运行中'}
                  onClick={() => void act({ type: 'schedule', id: t.id, action: 'delete' })}
                >
                  <Trash2 />
                </IconButton>
              </div>
            </article>
          ))}
        </div>
      )}
      {edit && (
        <TaskForm
          state={state}
          task={edit === 'new' ? undefined : edit}
          act={act}
          close={() => setEdit(undefined)}
        />
      )}
    </section>
  )
}
