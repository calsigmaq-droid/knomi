import type { Archive, Message, Transcript, Profile } from './types.js'
import {foreignArchive} from './foreign-history.js'
import { validateAttachments } from './attachments.js'

function record(x: unknown): Record<string, unknown> {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error('归档对象格式错误')
  return x as Record<string,unknown>
}
function string(x: unknown): string {
  if (typeof x !== 'string') throw new Error('归档包含无效文本')
  return x
}
function identifier(x: unknown): string {
  const s = string(x)
  if (!/^[a-zA-Z0-9_.:-]{1,180}$/.test(s)) throw new Error('归档包含无效标识')
  return s
}
function integer(x: unknown): number {
  if (typeof x !== 'number' || !Number.isSafeInteger(x) || x < 0 || x > 8640000000000000) throw new Error('归档包含无效数值')
  return x
}
function array(x: unknown): unknown[] {
  if (!Array.isArray(x)) throw new Error('归档列表缺失')
  return x
}
function readMessage(value: unknown): Message {
  const m = record(value)
  const { role, state } = m
  if (role !== 'user' && role !== 'assistant' && role !== 'tool') throw new Error('未知消息角色')
  if (state !== 'done' && state !== 'error' && state !== 'interrupted') throw new Error('未知消息状态')
  if(m.activity!==undefined&&(role!=='tool'||(m.activity!=='progress'&&m.activity!=='reasoning')))throw new Error('无效的过程记录')
  return { id: identifier(m.id), turn: identifier(m.turn), started: integer(m.started), position: integer(m.position),
    at: integer(m.at), role, state, text: string(m.text), ...(m.activity?{activity:m.activity as Message['activity']}:{}), ...(m.attachments?{attachments:validateAttachments(m.attachments)}:{}), ...(m.skill?{skill:string(m.skill)}:{}) }
}
function readSession(value: unknown): Transcript {
  const s = record(value)
  return { id: identifier(s.id), title: string(s.title), model: identifier(s.model), created: integer(s.created),
    updated: integer(s.updated), messages: array(s.messages).map(readMessage) }
}
const marker = '<!-- knomi.history/v1 -->'
const tick = String.fromCharCode(96).repeat(3)

export function decodeArchive(input: string,target:Profile={id:'me',name:'me'}): Archive {
  let source = input.replace(/^\uFEFF/,'').trim()
  if (!source.startsWith('{')&&!source.startsWith('[')) {
    const lines = source.replace(/\r\n/g,'\n').split('\n')
    const start = lines.lastIndexOf(marker)
    if (start < 0 || lines[start + 1] !== tick + 'json' || lines.at(-1) !== tick) throw new Error('请选择 knomi 导出的 Markdown 或 JSON 历史文件')
    source = lines.slice(start + 2,-1).join('\n')
  }
  const parsed=JSON.parse(source)
  if(parsed&&typeof parsed==='object'&&!Object.hasOwn(parsed,'format'))return foreignArchive(parsed,target)
  const data = record(parsed)
  if (data.format !== 'knomi.history' || data.version !== 1 || data.agent !== 'knomi') throw new Error('不支持的 knomi 归档版本')
  return { format: 'knomi.history', version: 1, agent: 'knomi', exported: integer(data.exported), profiles: array(data.profiles).map(raw => {
    const g = record(raw)
    const p = record(g.profile)
    return { profile: { id: identifier(p.id), name: string(p.name) }, sessions: array(g.sessions).map(readSession) }
  }) }
}

export function encodeArchive(data: Archive, format: 'md' | 'json'): string {
  if (format === 'json') return JSON.stringify(data,null,2) + '\n'
  const lines = ['# knomi · 聊天记录','']
  for (const { profile, sessions } of data.profiles) {
    lines.push('## ' + profile.name,'')
    for (const s of sessions) {
      lines.push('### ' + s.title,'')
      for (const m of s.messages) {
        const name = m.role === 'assistant' ? 'knomi' : m.role === 'user' ? profile.name : m.activity==='reasoning'?'模型思考':m.activity==='progress'?'步骤说明':'工具'
        lines.push('**'+name+'**'+(m.at?' · '+new Date(m.at).toISOString():'')+(m.state==='done'?'':' · '+m.state),'',m.text,'')
        for(const a of m.attachments??[]) lines.push('附件 · '+a.name+'（'+a.kind+'）','')
      }
    }
  }
  lines.push('---','','## 迁移数据','',marker,tick + 'json',JSON.stringify(data),tick,'')
  return lines.join('\n')
}
