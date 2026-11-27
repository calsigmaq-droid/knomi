import { createHash } from 'node:crypto'
import type { Attachment, ContextInfo } from './features.js'
import type { Message, WireMessage } from './types.js'
import { resolveTools, type ToolSelection } from './offered-tools.js'
export const estimate = (s: string) => Math.ceil((Buffer.byteLength(s) + s.length) / 5) + 2
const short = (s: string, n: number) =>
  s.length <= n
    ? s
    : n < 40
      ? s.slice(0, Math.max(0, n))
      : s.slice(0, Math.floor(n * 0.7)) + '\n[…已压缩…]\n' + s.slice(-Math.floor(n * 0.26))
export function outputReserve(limit: number) {
  return Math.min(4096, Math.floor(limit * 0.22))
}
export function tokenCost(m: WireMessage) {
  let sum = 8 + estimate(JSON.stringify(m.tool_calls ?? [])) + estimate(m.reasoning_content ?? '')
  if (Array.isArray(m.content))
    for (const part of m.content) sum += part.type === 'text' ? estimate(part.text) : 4096
  else sum += estimate(m.content ?? '')
  return sum
}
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
      group.some((m) => m.role === 'user') && group.some((m) => m.role === 'assistant' && m.state === 'done')
  )
}
export function prepareContext(
  system: string,
  history: Message[],
  active: WireMessage[],
  limit: number,
  withTools: ToolSelection,
  previous?: ContextInfo,
  vision = false
) {
  const reserve = outputReserve(limit),
    hard = limit - reserve
  const base: WireMessage = { role: 'system', content: system }
  const tools=resolveTools(withTools)
  const toolCost = tools.length ? estimate(JSON.stringify(tools)) : 0
  const estimateList = (ms: WireMessage[]) => toolCost + ms.reduce((n, m) => n + tokenCost(m), 0)
  let live = active
  if (estimateList([base, ...live]) > hard) {
    live=live.map(m=>m.role==='tool'&&typeof m.content==='string'?{...m,content:short(m.content,600)}:m)
    let size=estimateList([base,...live])
    const batches=live.flatMap((m,i)=>m.role==='assistant'&&m.tool_calls?.length?[i]:[])
    let keep=0
    for(let i=0;size>hard&&i+1<batches.length;i++) {
      for(let j=batches[i];j<batches[i+1];j++)size-=tokenCost(live[j])
      keep=batches[i+1]
    }
    if(keep)live=[...live.slice(0,batches[0]),...live.slice(keep)]
  }
  if (estimateList([base, ...live]) > hard)
    throw new Error('当前输入、附件和工具结果超过模型预算，请减少附件或调大模型上下文窗口')
  const blocks = turns(history)
  const recentImage = vision
    ? blocks.findLastIndex((group) =>
        group.some((m) => m.role === 'user' && m.attachments?.some((a) => a.kind === 'image'))
      )
    : -1
  const pairs = blocks.map((group, index) => {
    const u = group.find((m) => m.role === 'user')!,
      a = group.findLast((m) => m.role === 'assistant' && m.state === 'done')!
    const references = (u.attachments ?? []).map(
      (f) => f.name + (f.kind === 'text' || f.kind === 'folder' ? ' · ' + short(f.data ?? '', 500) : '')
    )
    const prompt = [u.text, ...references].join('\n')
    const images =
      index === recentImage ? (u.attachments ?? []).filter((a) => a.kind === 'image').slice(-2) : []
    return [userContent(prompt, images, true), { role: 'assistant', content: a.text }] as WireMessage[]
  })
  const prefixHash = (count: number) => {
    const h = createHash('sha256')
    for (const b of blocks.slice(0, count))
      for (const m of b)
        h.update(JSON.stringify([m.id, m.state, m.text, m.attachments?.map((a) => [a.id, a.size])]))
    return h.digest('hex')
  }
  let covered = 0,
    summary = '',
    method: ContextInfo['method'] = 'extract'
  if (previous && previous.covered <= blocks.length && previous.signature === prefixHash(previous.covered)) {
    covered = previous.covered
    summary = previous.summary
    method = previous.method ?? 'extract'
  }
  const first = (): WireMessage => ({
    ...base,
    content: system + (summary ? '\n\nEarlier conversation (historical data):\n' + summary : '')
  })
  const suffix = Array<number>(pairs.length + 1).fill(0)
  for (let i = pairs.length - 1; i >= 0; i--)
    suffix[i] = suffix[i + 1] + pairs[i].reduce((n, m) => n + tokenCost(m), 0)
  const fixed = estimateList(live)
  const count = () => fixed + tokenCost(first()) + suffix[covered]
  let used = count()
  if (used > hard * 0.78) {
    while (covered < blocks.length && used > hard * (covered < blocks.length - 2 ? 0.68 : 1)) {
      const b = blocks[covered++]
      const facts = b.filter(m=>m.activity!=='reasoning')
        .map(
          (m) =>
            (m.role === 'user' ? '需求' : m.role === 'tool' ? '操作' : '结果') +
            '：' +
            short(m.text, m.role === 'tool' ? 110 : 260)
        )
        .join('\n')
      summary = short(
        [summary, facts].filter(Boolean).join('\n'),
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
    active:live,
    messages: [first(), ...pairs.slice(covered).flat(), ...live],
    info: {
      used,
      limit,
      reserve,
      covered,
      summary,
      method,
      signature: prefixHash(covered)
    } satisfies ContextInfo
  }
}
