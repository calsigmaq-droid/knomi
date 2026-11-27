import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, join, posix } from 'node:path'
import { init, parse } from 'es-module-lexer'
import type { GraphNode, GraphEdge } from './features.js'
export const edgeKey = (e: GraphEdge) => JSON.stringify([e.from, e.to, e.relation])
const ignored = new Set([
  '.git',
  'node_modules',
  'dist',
  'release',
  'build',
  'target',
  '.venv',
  '.next',
  '.cache',
  '__pycache__',
  'vendor',
  'coverage',
  'tests',
  'fixtures'
])
const source = /\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|c|cpp)$/i
async function smallText(root: string, path: string) {
  const file = join(root, path)
  if ((await stat(file)).size > 160000) return ''
  return readFile(file, 'utf8')
}
export async function scanProject(root: string, signal: AbortSignal) {
  const files: string[] = [],
    queue = ['']
  let dirs = 0
  while (queue.length && files.length < 6000 && dirs < 2000) {
    signal.throwIfAborted()
    const dir = queue.shift()!
    dirs++
    const entries = (await readdir(join(root, dir), { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name)
    )
    for (const e of entries) {
      if (ignored.has(e.name) || (e.name.startsWith('.') && e.name !== '.claude-plugin')) continue
      const path = posix.join(dir, e.name)
      if (e.isDirectory()) queue.push(path)
      else if (e.isFile() && files.length < 6000) files.push(path)
    }
  }
  const available = new Set(files),
    nodes = new Map<string, GraphNode>(),
    edges = new Map<string, GraphEdge>()
  const add = (
    id: string,
    label: string,
    kind: GraphNode['kind'],
    description: string,
    evidence: string[]
  ) => {
    if (!nodes.has(id)) nodes.set(id, { id, label, kind, description, evidence })
    return id
  }
  const link = (from: string, to: string, relation: string, evidence: string) => {
    const edge = { from, to, relation, evidence }
    if (from !== to && !edges.has(edgeKey(edge))) edges.set(edgeKey(edge), edge)
  }
  const name = basename(root)
  add('project', name, 'project', '工作区根目录。', files.includes('README.md') ? ['README.md'] : ['.'])
  function owner(file: string) {
    const parts = file.split('/')
    if (parts.length === 1) return 'project'
    const group =
      ['mods', 'packages', 'apps', 'plugins', 'crates', 'examples'].includes(parts[0]) && parts.length >= 3
        ? parts.slice(0, 2).join('/')
        : parts[0]
    const id = 'component:' + group
    if (!nodes.has(id)) {
      add(
        id,
        group,
        'component',
        '项目目录 ' +
          group +
          '，包含 ' +
          files.filter((f) => f.startsWith(group + '/')).length +
          ' 个已索引文件。',
        [group]
      )
      link('project', id, '包含', group)
    }
    return id
  }
  const entryIds = new Map<string, string>()
  function entry(file: string, decl: string) {
    if (!available.has(file)) return
    const id = add(
      'entry:' + file,
      basename(file),
      'entry',
      decl === file
        ? '按文件命名识别的入口候选 ' + file + '。'
        : '清单 ' + decl + ' 声明的入口 ' + file + '。',
      [...new Set([file, decl])]
    )
    link(owner(file), id, '入口', decl)
    entryIds.set(file, id)
  }
  for (const file of files.filter((f) => source.test(f))) owner(file)
  for (const file of files
    .filter((f) => /(?:^|\/)(?:package\.json|plugin\.json|hooks\.json)$/.test(f))
    .slice(0, 120)) {
    signal.throwIfAborted()
    let manifest
    try {
      manifest = JSON.parse(await smallText(root, file))
    } catch {
      continue
    }
    if (!manifest || typeof manifest !== 'object') continue
    const component = owner(file)
    if (
      typeof manifest.description === 'string' &&
      (file.endsWith('package.json') || file.endsWith('/plugin.json'))
    ) {
      const node = nodes.get(component)!
      node.description = manifest.description.slice(0, 2000)
      node.evidence = [file, ...node.evidence]
    }
    const targets = [
      manifest.main,
      manifest.module,
      ...(typeof manifest.bin === 'string' ? [manifest.bin] : Object.values(manifest.bin ?? {})),
      ...(Array.isArray(manifest.modules) ? manifest.modules : [])
    ]
    for (const target of targets)
      if (typeof target === 'string') entry(posix.normalize(posix.join(posix.dirname(file), target)), file)
    for (const dep of Object.keys(manifest.dependencies ?? {}).slice(0, 45)) {
      const id = add('dep:' + dep, dep, 'dependency', '清单中声明的运行时依赖。', [file])
      link(component, id, '依赖', file)
    }
  }
  for (const file of files
    .filter((f) => /(^|\/)(main|app|cli|__main__)\.(tsx?|jsx?|py|go|rs)$/.test(f))
    .slice(0, 30))
    entry(file, file)
  if (!entryIds.size)
    for (const file of files.filter((f) => /^(?:src\/)?index\.[jt]sx?$/.test(f)).slice(0, 4))
      entry(file, file)
  await init
  const candidates = [
    ...new Set([...entryIds.keys(), ...files.filter((f) => /\.[cm]?[jt]sx?$/.test(f))])
  ].slice(0, 200)
  for (const file of candidates) {
    signal.throwIfAborted()
    try {
      const [imports] = parse(await smallText(root, file))
      for (const ref of imports) {
        const spec = ref.n
        if (!spec) continue
        const from = entryIds.get(file) ?? owner(file)
        if (spec.startsWith('.')) {
          const p = posix.normalize(posix.join(posix.dirname(file), spec)).replace(/\.js$/, '')
          const target = [p, p + '.ts', p + '.tsx', p + '.js', p + '/index.ts', p + '/index.js'].find((x) =>
            available.has(x)
          )
          if (target) link(from, entryIds.get(target) ?? owner(target), '引用', file)
        } else {
          const dep = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
          const id = add('dep:' + dep, dep, 'dependency', '在模块引用中出现。', [file])
          link(from, id, '引用', file)
        }
      }
    } catch {
      /* Source without parsable ESM contributes its declared entry and manifest evidence. */
    }
  }
  for (const node of nodes.values()) {
    if (node.kind !== 'component' && node.kind !== 'project') continue
    const base = node.kind === 'project' ? '' : node.label + '/'
    const readme = files.find((p) => p.toLowerCase() === (base + 'README.md').toLowerCase())
    if (!readme) continue
    const intro = (await smallText(root, readme))
      .split(/\r?\n\s*\r?\n/)
      .map((p) => p.trim())
      .find((p) => p.length > 32 && !/^[#<|!\[\x60>]/.test(p))
    if (intro && !node.description.includes(intro.slice(0, 80))) {
      node.description += '\n\n' + intro.replace(/\s+/g, ' ').slice(0, 650)
      if (!node.evidence.includes(readme)) node.evidence.push(readme)
    }
  }
  const coverage =
    '索引 ' +
    files.length +
    ' 个文件，检查 ' +
    candidates.length +
    ' 个模块。测试、依赖缓存和构建产物略过。' +
    (queue.length ? '达到扫描边界。' : '')
  return { nodes: [...nodes.values()], edges: [...edges.values()], coverage }
}
