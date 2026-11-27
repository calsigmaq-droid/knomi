import { createHash } from 'node:crypto'
import type { Attachment, ContextInfo } from './features.js'
import type { Message, WireMessage } from './types.js'
import { resolveTools, type ToolSelection } from './offered-tools.js'
import { DEFAULT_OUTPUT_TOKENS } from './limits.js'
import { estimate, excerpt as short, tokenCost } from './token-budget.js'
import { ToolContext } from './tool-context.js'
export { estimate, tokenCost } from './token-budget.js'
export function userContent(text: string, files: Attachment[], vision: boolean): WireMessage {
  const parts: Exclude<WireMessage['content'], string | null> = [{ type: 'text', text }]
  let remaining = 20000
  for (const a of files) {
    if (a.kind === 'image') {
      if (!vision) throw new Error('当前模型未启用图片输入，请选择视觉模型或移除图片')
      parts.push(
        { type: 'text', text: '附件 ' + a.name },
        { type: 'image_url', image_url: { url: 'data:' + a.mime + ';base64,' + a.data } }
      )
    } else {
      const content =
        a.kind === 'binary'
          ? '[保留原文件；此二进制格式仅提供名称与大小]'
          : short(a.data ?? '', Math.max(80, Math.min(8000, remaining)))
      remaining -= content.length
      parts.push({ type: 'text', text: '附件 ' + a.name + ' (' + a.size + ' bytes)\n' + content })
    }
  }
  return {
    role: 'user',
    content: files.some((a) => a.kind === 'image')
      ? parts
      : parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n\n')
  }
}
function turns(history: Message[]) {
  const grouped = new Map<string, Message[]>()
  for (const m of history) {
    const row = grouped.get(m.turn) ?? []
    row.push(m)
    grouped.set(m.turn, row)
  }
  return [...grouped.values()].filter(
    (group) =>
      group.some((m) => m.role === 'user') &&
      group.some((m) => (m.role === 'assistant' && m.state === 'done') || (m.role === 'tool' && !m.activity))
  )
}
/** Fingerprint and project immutable transcript history once per user turn. */
export function prepareHistory(history: Message[], vision = false) {
  const blocks = turns(history)
  const recentImage = vision
    ? blocks.findLastIndex((group) =>
        group.some((m) => m.role === 'user' && m.attachments?.some((a) => a.kind === 'image'))
      )
    : -1
  const hash = createHash('sha256'),
    signatures = [hash.copy().digest('hex')],
    facts: string[] = []
  const pairs = blocks.map((group, index) => {
    const user = group.find((m) => m.role === 'user')!,
      reply = group.findLast((m) => m.role === 'assistant' && m.state === 'done')
    const results = group.filter((m) => m.role === 'tool' && !m.activity)
    const refs = results
      .slice(-3)
      .map((m) => short(m.text.split('\n', 1)[0], 95) + ' [' + m.id + ']')
      .join(', ')
    const answer =
      reply?.text ??
      'This turn ended without a completed answer. Stored tool records: ' + results.length + '. ' + refs
    facts.push(
      '需求：' + short(user.text, 260) + '\n结果：' + short(answer, 260) + (refs ? '\n工具记录：' + refs : '')
    )
    for (const m of group)
      hash.update(JSON.stringify([m.id, m.state, m.text, m.attachments?.map((a) => [a.id, a.size])]))
    signatures.push(hash.copy().digest('hex'))
    const references = (user.attachments ?? []).map(
      (f) => f.name + (f.kind === 'text' || f.kind === 'folder' ? ' · ' + short(f.data ?? '', 500) : '')
    )
    const images =
      index === recentImage ? (user.attachments ?? []).filter((a) => a.kind === 'image').slice(-2) : []
    return [
      userContent([user.text, ...references].join('\n'), images, true),
      { role: 'assistant', content: answer }
    ] as WireMessage[]
  })
  const suffix = Array<number>(pairs.length + 1).fill(0)
  for (let i = pairs.length - 1; i >= 0; i--)
    suffix[i] = suffix[i + 1] + pairs[i].reduce((sum, m) => sum + tokenCost(m), 0)
  return { pairs, signatures, facts, suffix }
}
export function prepareContext(
  system: string,
  history: Message[] | ReturnType<typeof prepareHistory>,
  active: WireMessage[],
  limit: number,
  withTools: ToolSelection,
  previous?: ContextInfo,
  vision = false,
  requestedOutput = DEFAULT_OUTPUT_TOKENS,
  toolContext = new ToolContext()
) {
  // On a small window, target at least half for input. The actual max_tokens is computed after projection.
  const hard = limit - Math.min(requestedOutput, Math.floor(limit / 2))
  const base: WireMessage = { role: 'system', content: system }
  const tools = resolveTools(withTools)
  const toolCost = tools.length ? estimate(JSON.stringify(tools)) : 0
  const estimateList = (ms: WireMessage[]) => toolCost + ms.reduce((n, m) => n + tokenCost(m), 0)
  const projected = toolContext.project(active, hard - tokenCost(base) - toolCost, limit)
  const live = projected.messages
  if (estimateList([base, ...live]) > hard)
    throw new Error('当前输入、附件和工具结果超过模型预算，请减少附件或调大模型上下文窗口')
  const { pairs, signatures, facts, suffix } = Array.isArray(history)
    ? prepareHistory(history, vision)
    : history
  let covered = 0,
    summary = '',
    method: ContextInfo['method'] = 'extract'
  if (previous && previous.covered <= pairs.length && previous.signature === signatures[previous.covered]) {
    covered = previous.covered
    summary = previous.summary
    method = previous.method ?? 'extract'
  }
  const first = (): WireMessage => ({
    ...base,
    content: system + (summary ? '\n\nEarlier conversation (historical data):\n' + summary : '')
  })
  const fixed = estimateList(live)
  const count = () => fixed + tokenCost(first()) + suffix[covered]
  let used = count()
  if (used > hard * 0.78) {
    while (covered < pairs.length && used > hard * (covered < pairs.length - 2 ? 0.68 : 1)) {
      const fact = facts[covered++]
      summary = short(
        [summary, fact].filter(Boolean).join('\n'),
        Math.max(280, Math.min(4200, Math.floor(hard * 0.15)))
      )
      method = 'extract'
      used = count()
    }
  }
  if (used > hard) {
    summary = short(summary, Math.max(0, Math.min(160, (hard - estimateList([base, ...live])) * 2)))
    used = count()
  }
  if (used > hard) throw new Error('上下文空间不足，请缩短本轮输入')
  return {
    active: live,
    messages: [first(), ...pairs.slice(covered).flat(), ...live],
    info: {
      used,
      limit,
      reserve: Math.min(requestedOutput, limit - used),
      toolContext: projected.stats,
      covered,
      summary,
      method,
      signature: signatures[covered]
    } satisfies ContextInfo
  }
}
