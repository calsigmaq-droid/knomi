import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { parse } from 'yaml'
import type { Skill } from './features.js'
import type { Store } from './store.js'

const builtinSource = readFileSync(new URL('../extensions/skills/map-project/SKILL.md', import.meta.url), 'utf8')
export function parseSkill(file: string, source: string, builtin = false): Skill {
  if (!source.trim() || Buffer.byteLength(source) > 64000 || source.includes('\0'))
    throw new Error('Skill 应为 64 KB 以内的 Markdown 文本')
  const lines = source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
  let meta: Record<string, unknown> = {}
  if (lines[0].trim() === '---') {
    const end = lines.findIndex((s, i) => i > 0 && s.trim() === '---')
    if (end < 0) throw new Error('Skill 的 YAML 元数据未闭合')
    meta = parse(lines.slice(1, end).join('\n')) ?? {}
    if (typeof meta !== 'object' || Array.isArray(meta)) throw new Error('无效的 Skill 元数据')
    lines.splice(0, end + 1)
  }
  const body = lines.join('\n').trim()
  if (!body) throw new Error('Skill 正文为空')
  const title = lines
    .find((l) => l.startsWith('# '))
    ?.slice(2)
    .trim()
  const name = String(meta.name || title || basename(file, '.md'))
    .trim()
    .slice(0, 120)
  const description = String(meta.description || lines.find((l) => l.trim() && !l.startsWith('#')) || name)
    .trim()
    .slice(0, 600)
  return {
    id: builtin ? 'map-project' : 'import-' + createHash('sha256').update(name).digest('hex').slice(0, 24),
    name,
    description,
    body,
    builtin
  }
}
const builtin = parseSkill('SKILL.md', builtinSource, true)
builtin.english={description:'Map entry points, components and dependencies. Maintain the project graph and its notes from source evidence.',
  body:readFileSync(new URL('../extensions/skills/map-project/SKILL.en.md',import.meta.url),'utf8')}
export class Skills {
  constructor(private store: Store) {}
  list(): Skill[] {
    return [builtin, ...JSON.parse(this.store.pref('installedSkills', '[]'))]
  }
  install(file: string, body: string) {
    const skill = parseSkill(file, body)
    if (skill.name === builtin.name) throw new Error('此名称由内置 Skill 使用')
    this.store.setPref(
      'installedSkills',
      JSON.stringify([...this.list().filter((s) => !s.builtin && s.id !== skill.id), skill])
    )
    return skill
  }
  remove(id: string) {
    if (id === builtin.id) throw new Error('内置 Skill 随应用提供')
    this.store.setPref(
      'installedSkills',
      JSON.stringify(this.list().filter((s) => !s.builtin && s.id !== id))
    )
  }
}
