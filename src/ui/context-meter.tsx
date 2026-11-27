import { useContext, useId, useMemo } from 'react'
import type { Snapshot } from '../bridge.js'
import { DEFAULT_CONTEXT_WINDOW } from '../limits.js'
import { LanguageContext, useText } from './language.js'

export function ContextMeter({ state }: { state: Snapshot }) {
  const ui = useText(),
    language = useContext(LanguageContext),
    id = useId()
  const limit = state.models.find((m) => m.id === state.model)?.contextWindow ?? DEFAULT_CONTEXT_WINDOW
  const last = state.context
  const matches = !!last && last.limit === limit && (!last.model || last.model === state.model)
  const fallback = useMemo(() => {
    if (matches) return 0
    const encoder = new TextEncoder()
    return state.messages.reduce(
      (n, m) =>
        m.role === 'tool' || m.state !== 'done'
          ? n
          : n + Math.ceil((m.text.length + encoder.encode(m.text).length) / 5) + 10,
      0
    )
  }, [matches, state.messages])
  const used = matches ? last.used : fallback,
    pct = Math.min(100, Math.max(0, (used / limit) * 100))
  const number = new Intl.NumberFormat(language)
  const values = number.format(used) + ' / ' + number.format(limit) + ' tokens'
  const description =
    ui(matches && last.measured ? 'API 返回的最近用量' : '上下文用量估算') +
    ' · ' +
    values +
    ' · ' +
    number.format(Math.round(pct * 10) / 10) +
    '%'
  return (
    <span
      className="usage-meter"
      tabIndex={0}
      role="meter"
      aria-label={ui('上下文用量')}
      aria-valuemin={0}
      aria-valuemax={limit}
      aria-valuenow={Math.min(used, limit)}
      aria-valuetext={description}
      aria-describedby={id}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
        <circle className="meter-track" cx="12" cy="12" r="8.5" />
        <circle
          className="meter-fill"
          cx="12"
          cy="12"
          r="8.5"
          pathLength="100"
          strokeDasharray={pct + ' ' + (100 - pct)}
          transform="rotate(-90 12 12)"
        />
      </svg>
      <span className="meter-tip" role="tooltip" id={id}>
        <b>{values}</b>
        <span>
          {description.split(' · ')[0]} · {number.format(Math.round(pct * 10) / 10)}%
        </span>
        {matches && last.covered > 0 && <span>{ui('已压缩 {count} 轮', { count: last.covered })}</span>}
        {matches && !!last.toolContext?.olderResults && <span>{ui('早期工具批次约 {tokens} tokens',{tokens:number.format(last.toolContext.olderTokens)})}</span>}
        {matches && !!last.toolContext?.pagedResults && <span>{ui('本批 {count} 条结果可分页回读',{count:last.toolContext.pagedResults})}</span>}
        {matches && last.measured && last.inputTokens!==undefined && last.outputTokens!==undefined &&
          <span>{ui('输入 {input} · 输出 {output}',{input:number.format(last.inputTokens),output:number.format(last.outputTokens)})}</span>}
        {matches && <span>{ui('本次输出额度 {tokens} tokens',{tokens:number.format(last.reserve)})}</span>}
      </span>
    </span>
  )
}
