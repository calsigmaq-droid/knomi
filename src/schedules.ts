import { randomUUID } from 'node:crypto'
import type { Store } from './store.js'
import type { Schedule, ScheduleInput } from './features.js'
export function nextOccurrence(task: ScheduleInput, now: number) {
  if (task.frequency === 'once') return task.next
  if (task.frequency === 'interval') {
    const step = task.minutes * 60000
    return task.next + (Math.floor(Math.max(0, now - task.next) / step) + 1) * step
  }
  const date = new Date(task.next),
    stride = task.frequency === 'weekly' ? 7 : 1
  const days = Math.floor(Math.max(0, now - task.next) / 86400000)
  date.setDate(date.getDate() + Math.floor(days / stride) * stride)
  while (date.getTime() <= now) date.setDate(date.getDate() + stride)
  return date.getTime()
}
export class Schedules {
  private key = 'scheduledTasks'
  private running?: Promise<void>
  private controller?: AbortController
  constructor(
    private store: Store,
    private run: (t: Schedule, signal: AbortSignal) => Promise<string>,
    private refresh: () => void
  ) {
    const rows = this.all()
    if (rows.some((r) => r.status === '运行中'))
      this.write(rows.map((r) => (r.status === '运行中' ? { ...r, status: '上次运行中断' } : r)))
  }
  all(): Schedule[] {
    return JSON.parse(this.store.pref(this.key, '[]'))
  }
  private write(rows: Schedule[]) {
    this.store.setPref(this.key, JSON.stringify(rows))
  }
  unlinkResults(owner: string, sessions: ReadonlySet<string>) {
    if (!sessions.size) return
    const rows = this.all()
    const matches = (task: Schedule) => task.owner === owner && sessions.has(task.session)
    if (rows.some(task => matches(task) && task.status === '运行中')) throw new Error('此会话仍在运行，请结束后再删除')
    if (rows.some(matches)) this.write(rows.map(task => matches(task) ? {...task, session: ''} : task))
  }
  edit(owner: string, workspace: string, input: ScheduleInput, id?: string) {
    if (
      !input.name?.trim() ||
      !input.prompt?.trim() ||
      input.prompt.length > 32000 ||
      !Number.isFinite(input.next) ||
      input.next < 1 ||
      !['interval', 'daily', 'weekly', 'once'].includes(input.frequency) ||
      !['ask', 'assist', 'full'].includes(input.permission) ||
      !Number.isInteger(input.minutes) ||
      input.minutes < 1 ||
      input.minutes > 525600
    )
      throw new Error('请检查任务名称、提示词与执行时间')
    const rows = this.all(),
      old = rows.find((r) => r.id === id && r.owner === owner)
    if (id && (!old || old.status === '运行中')) throw new Error('任务不可编辑')
    const task: Schedule = {
      ...input,
      id: old?.id ?? randomUUID(),
      owner,
      workspace: old?.workspace ?? workspace,
      enabled: old?.enabled ?? true,
      last: old?.last ?? 0,
      status: old?.status ?? '待运行',
      session: old?.session ?? ''
    }
    this.write([...rows.filter((r) => r.id !== id), task])
  }
  change(owner: string, id: string, action: 'toggle' | 'delete' | 'run') {
    const rows = this.all(),
      task = rows.find((r) => r.owner === owner && r.id === id)
    if (!task || task.status === '运行中') throw new Error('任务不存在或正在运行')
    if (action === 'run') {
      if (this.running) throw new Error('已有定时任务在运行')
      this.start(task, false)
      return
    }
    if (action === 'toggle') task.enabled = !task.enabled
    this.write(action === 'delete' ? rows.filter((r) => r.id !== id) : rows)
  }
  tick(now = Date.now()) {
    if (this.running) return
    const task = this.all()
      .filter((t) => t.enabled && t.next <= now)
      .sort((a, b) => a.next - b.next)[0]
    if (task) this.start(task, true, now)
  }
  private start(task: Schedule, scheduled: boolean, now = Date.now()) {
    this.store.transaction(() => {
      const rows = this.all(),
        index = rows.findIndex((r) => r.id === task.id)
      if (index < 0) throw new Error('任务不存在')
      task = {
        ...task,
        last: now,
        status: '运行中',
        session: this.store.createSession(task.owner, '定时 · ' + task.name, task.model).id
      }
      if (scheduled) {
        task.enabled = task.frequency !== 'once'
        task.next = nextOccurrence(task, now)
      }
      rows[index] = task
      this.write(rows)
      this.store.setPref('workspace/' + task.owner + '/' + task.session, task.workspace)
    })
    this.controller = new AbortController()
    this.refresh()
    this.running = this.run(task, this.controller.signal)
      .catch((e) => '失败 · ' + (e as Error).message)
      .then((status) => {
        this.write(this.all().map((r) => (r.id === task.id ? { ...r, status } : r)))
      })
      .finally(() => {
        this.running = undefined
        this.controller = undefined
        this.refresh()
      })
  }
  async stop() {
    this.controller?.abort()
    await this.running
  }
}
