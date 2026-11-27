import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Activity, ArrowDownToLine, ChevronDown, ChevronRight, Terminal } from 'lucide-react'
import type { Message } from '../types.js'
import type { StepPreview } from '../bridge.js'
import { IconButton } from './controls.js'
import { useText } from './language.js'

export function groupTurns(messages: Message[]) {
  const turns = new Map<string, { id: string; users: Message[]; steps: Message[]; answers: Message[] }>()
  for (const m of messages) {
    const t = turns.get(m.turn) ?? { id: m.turn, users: [], steps: [], answers: [] }
    ;(m.role === 'user' ? t.users : m.role === 'tool' ? t.steps : t.answers).push(m)
    turns.set(t.id, t)
  }
  return [...turns.values()]
}
export function TurnProgress({
  steps,
  active,
  preview,
  download
}: {
  steps: Message[]
  active: boolean
  preview?: StepPreview
  download: (id: string) => void
}) {
  const ui = useText(),
    [open, setOpen] = useState(active),
    area = useRef<HTMLDivElement>(null),
    follow = useRef(true)
  useEffect(() => {
    setOpen(active)
    follow.current = true
  }, [active])
  useLayoutEffect(() => {
    if (open && area.current && follow.current) area.current.scrollTop = area.current.scrollHeight
  }, [steps.length, preview, open])
  if (!steps.length && !preview?.text && !preview?.reasoning) return null
  const textLabel = (m: Message) => ui(m.activity === 'reasoning' ? '模型思考' : '步骤说明')
  return (
    <section className="turn-progress">
      <button className="progress-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Activity size={14} />
        <span>{ui('执行过程')}</span>
        {steps.length > 0 && <small>{steps.length}</small>}
        {open ? <ChevronDown /> : <ChevronRight />}
      </button>
      {open && (
        <div
          className="progress-scroll"
          ref={area}
          tabIndex={0}
          role="region"
          aria-label={ui('过程记录')}
          onScroll={(e) => {
            const el = e.currentTarget
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 30
          }}
        >
          {steps.map((m) => (
            <div className="step-line" key={m.id}>
              {m.activity ? (
                <>
                  <b>{textLabel(m)}</b>
                  <p>{m.text}</p>
                </>
              ) : (
                <details className="tool-trace">
                  <summary>
                    <Terminal size={13} />
                    {m.text.split('\n', 1)[0]}
                  </summary>
                  <pre>{m.text.split('\n').slice(1).join('\n') || ui('已完成')}</pre>
                </details>
              )}
              <IconButton label={ui('导出此消息')} disabled={active} onClick={() => download(m.id)}>
                <ArrowDownToLine size={12} />
              </IconButton>
            </div>
          ))}
          {preview?.reasoning && (
            <div className="step-line">
              <b>{ui('模型思考')}</b>
              <p>{preview.reasoning}</p>
            </div>
          )}
          {preview?.text && (
            <div className="step-line">
              <b>{ui('正在生成…')}</b>
              <p>{preview.text}</p>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
