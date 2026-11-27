import { createHash } from 'node:crypto'
import type { Archive, Message, Profile, Transcript } from './types.js'

type Row = Record<string, unknown>
const row = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {})
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const id = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')
function millis(v: unknown) {
  const n = typeof v === 'number' ? (v < 1e11 ? v * 1000 : v) : typeof v === 'string' ? Date.parse(v) : 0
  return Number.isFinite(n) && n >= 0 && n <= 8640000000000000 ? Math.round(n) : 0
}
function body(v: unknown): string {
  if (typeof v === 'string') return v
  if (Array.isArray(v))
    return v
      .map((block) => {
        if (typeof block === 'string') return block
        const item = row(block)
        if (['thinking', 'reasoning', 'redacted_thinking'].includes(str(item.type))) return ''
        return str(item.text) || str(item.content)
      })
      .filter(Boolean)
      .join('\n\n')
  const value = row(v)
  return Array.isArray(value.parts) ? body(value.parts) : str(value.text)
}
function activeBranch(chat: Row): unknown[] {
  const tree = row(chat.mapping),
    seen = new Set<string>(),
    messages: unknown[] = []
  let cursor = str(chat.current_node)
  if (!cursor) {
    const leaves = Object.keys(tree).filter((key) => {
      const children = row(tree[key]).children
      return !Array.isArray(children) || !children.length
    })
    if (leaves.length !== 1) throw new Error('无法确定 ChatGPT 会话的当前分支')
    cursor = leaves[0]
  }
  while (cursor) {
    if (seen.has(cursor) || !Object.hasOwn(tree, cursor)) throw new Error('ChatGPT 会话分支损坏')
    seen.add(cursor)
    const node = row(tree[cursor])
    if (node.message) messages.push(node.message)
    cursor = str(node.parent)
  }
  return messages.reverse()
}
function transcript(chat: Row): Transcript | null {
  const kind = chat.mapping ? 'ChatGPT' : Array.isArray(chat.chat_messages) ? 'Claude' : 'Chat'
  const raw = kind === 'ChatGPT' ? activeBranch(chat) : kind === 'Claude' ? chat.chat_messages : chat.messages
  if (!Array.isArray(raw)) throw new Error('未识别的聊天导出格式')
  const entries = raw.flatMap((value) => {
    const m = row(value),
      role = str(row(m.author).role) || str(m.sender) || str(m.role)
    if (row(m.metadata).is_visually_hidden_from_conversation === true) return []
    if (!['user', 'human', 'assistant', 'tool'].includes(role)) return []
    const text = str(m.text) || body(m.content)
    if (!text) return []
    return [
      {
        role: role === 'human' ? 'user' : (role as Message['role']),
        text,
        key: str(m.uuid) || str(m.id),
        at: millis(m.create_time ?? m.created_at ?? m.timestamp)
      }
    ]
  })
  if (!entries.length) return null
  const title = (str(chat.title) || str(chat.name) || entries[0].text.split('\n')[0]).slice(0, 160)
  const sid = id(kind, str(chat.conversation_id) || str(chat.uuid) || str(chat.id) || id(title, entries))
  const messages: Message[] = [],
    duplicates = new Set<string>()
  let turn = '',
    started = 0,
    position = 0
  for (const [i, m] of entries.entries()) {
    const key = id(sid, m.key || i)
    if (duplicates.has(key)) throw new Error('导出文件包含重复的消息标识')
    duplicates.add(key)
    if (m.role === 'user' || !turn) {
      turn = id('turn', key)
      started = Math.max(started + 1, m.at)
      position = 0
    }
    messages.push({
      id: key,
      turn,
      started,
      position: position++,
      role: m.role,
      state: 'done',
      text: m.text,
      at: m.at
    })
  }
  return {
    id: sid,
    title,
    model: 'demo',
    created: millis(chat.create_time ?? chat.created_at) || messages[0].at,
    updated: millis(chat.update_time ?? chat.updated_at) || messages.at(-1)!.at,
    messages
  }
}
export function foreignArchive(raw: unknown, target: Profile): Archive {
  const items = Array.isArray(raw) ? raw : [raw]
  if (!items.length) throw new Error('未识别的聊天导出格式')
  const chats = items.every((m) => typeof row(m).role === 'string') ? [{ messages: items }] : items.map(row)
  const sessions = chats.map(transcript).filter((s): s is Transcript => s !== null)
  if (!sessions.length) throw new Error('会话没有可导入的文本消息')
  return {
    format: 'knomi.history',
    agent: 'knomi',
    version: 1,
    exported: Date.now(),
    profiles: [{ profile: target, sessions }]
  }
}
