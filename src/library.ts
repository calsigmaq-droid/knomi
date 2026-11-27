import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  writeFileSync
} from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { Approval } from './types.js'
import type { GraphPatch, LibraryFile, ProjectGraph, GraphNode, GraphEdge } from './features.js'
import { edgeKey, scanProject } from './project-scan.js'
const empty = (): ProjectGraph => ({ version: 1, revision: 0, updated: 0, nodes: [], edges: [] })
function within(root: string, file: string) {
  const p = relative(root, file)
  return !isAbsolute(p) && p !== '..' && !p.startsWith('..' + sep)
}
function atomic(file: string, content: string | Buffer) {
  const tmp = file + '.' + randomUUID() + '.tmp'
  writeFileSync(tmp, content, { flag: 'wx', mode: 0o600 })
  renameSync(tmp, file)
}
export function componentMarkdown(g: ProjectGraph) {
  const lines = ['# 项目组件说明', '', '<!-- knomi revision ' + g.revision + ' -->', '', g.coverage ?? '', '']
  for (const n of g.nodes) {
    lines.push(
      '## ' + n.label,
      '',
      n.description,
      '',
      ...(n.note ? [n.note, ''] : []),
      '证据 · ' + n.evidence.join('、'),
      ''
    )
    for (const e of g.edges.filter((e) => e.from === n.id))
      lines.push(
        '- ' +
          e.relation +
          ' → ' +
          (g.nodes.find((n) => n.id === e.to)?.label ?? e.to) +
          '（' +
          e.evidence +
          '）'
      )
    lines.push('')
  }
  return lines.join('\n')
}
function checkNode(n: GraphNode) {
  if (
    !n ||
    typeof n.id !== 'string' ||
    !n.id ||
    n.id.length > 500 ||
    typeof n.label !== 'string' ||
    !n.label ||
    !['project', 'component', 'entry', 'dependency'].includes(n.kind) ||
    typeof n.description !== 'string' ||
    !Array.isArray(n.evidence) ||
    !n.evidence.every((e) => typeof e === 'string') ||
    (n.note !== undefined && typeof n.note !== 'string')
  )
    throw new Error('图谱节点格式错误')
}
export class ProjectLibrary {
  readonly root: string
  readonly directory: string
  constructor(data: string, root: string) {
    this.root = realpathSync(root)
    const canonical = process.platform === 'win32' ? this.root.toLowerCase() : this.root
    this.directory = join(data, 'projects', createHash('sha256').update(canonical).digest('hex'))
    if (within(this.root, this.directory))
      throw new Error('项目附加目录需要位于工程之外，请选择更具体的工程或设置工程外的 KNOMI_HOME')
    mkdirSync(join(this.directory, 'files'), { recursive: true, mode: 0o700 })
    if (
      realpathSync(this.directory) !== this.directory ||
      realpathSync(join(this.directory, 'files')) !== join(this.directory, 'files')
    )
      throw new Error('项目资料目录链接不可用')
  }
  graph(): ProjectGraph {
    const file = join(this.directory, 'graph.json')
    if (!existsSync(file)) return empty()
    const g = JSON.parse(readFileSync(this.checked('graph.json'), 'utf8')) as ProjectGraph
    if (g.version !== 1 || !Array.isArray(g.nodes) || !Array.isArray(g.edges))
      throw new Error('不支持的项目图谱格式')
    const doc = join(this.directory, 'components.md')
    if (
      !existsSync(doc) ||
      !readFileSync(this.checked('components.md'), 'utf8')
        .slice(0, 100)
        .includes('<!-- knomi revision ' + g.revision + ' -->')
    )
      atomic(doc, componentMarkdown(g))
    return g
  }
  private checked(path: string, missing = false) {
    if (!path || isAbsolute(path) || path.split(/[/\\]/).some((p) => !p || p === '..' || p === '.'))
      throw new Error('无效的附加文件路径')
    const file = resolve(this.directory, path)
    if (!within(this.directory, file)) throw new Error('文件不在项目资料目录')
    const parent = realpathSync(join(file, '..'))
    if (parent !== join(file, '..') || !within(this.directory, parent)) throw new Error('目录链接不可用')
    if (existsSync(file) || !missing) {
      if (lstatSync(file).isSymbolicLink() || realpathSync(file) !== file) throw new Error('文件链接不可用')
    }
    return file
  }
  view() {
    const graph = this.graph(),
      files: LibraryFile[] = []
    const walk = (rel: string) => {
      for (const e of readdirSync(join(this.directory, rel), { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name)
      )) {
        const path = (rel ? rel + '/' : '') + e.name
        if (e.isDirectory() && (rel || e.name === 'files')) walk(path)
        else if (e.isFile() && !e.name.endsWith('.tmp'))
          files.push({ path, size: lstatSync(this.checked(path)).size })
      }
    }
    walk('')
    return { directory: this.directory, graph, files }
  }
  read(path: string) {
    const file = this.checked(path)
    if (lstatSync(file).size > 2 * 1024 * 1024) throw new Error('此文件较大，请在系统目录中打开')
    const data = readFileSync(file)
    if (data.includes(0)) throw new Error('二进制文件可在系统目录中打开')
    return new TextDecoder('utf8', { fatal: true }).decode(data)
  }
  addFile(name: string, data: Buffer) {
    const clean = basename(name)
    const file = this.checked('files/' + clean, true)
    writeFileSync(file, data, { flag: 'wx', mode: 0o600 })
  }
  async note(path: string, content: string, approve: Approval, signal: AbortSignal) {
    if (
      !path.startsWith('files/') ||
      !path.endsWith('.md') ||
      typeof content !== 'string' ||
      content.length > 64000
    )
      throw new Error('笔记须保存在 files/ 下的 Markdown 文件中')
    const file = this.checked(path, true),
      before = existsSync(file) ? this.read(path) : null
    if (!(await approve({ scope: 'library', path, before, after: content }))) return '用户已拒绝此次修改'
    signal.throwIfAborted()
    if ((existsSync(file) ? this.read(path) : null) !== before) throw new Error('文件在预览后已改变')
    atomic(this.checked(path, true), content)
    return '已保存 ' + path
  }
  private async commit(original: ProjectGraph, next: ProjectGraph, approve: Approval, signal: AbortSignal) {
    const unchanged =
      JSON.stringify({ ...next, updated: 0, revision: 0 }) ===
      JSON.stringify({ ...original, updated: 0, revision: 0 })
    if (unchanged) return '图谱已是最新版本 r' + original.revision
    next.revision = original.revision + 1
    next.updated = Date.now()
    const after = JSON.stringify(next, null, 2)
    if (
      !(await approve({
        scope: 'library',
        path: 'graph.json',
        before: original.revision ? JSON.stringify(original, null, 2) : null,
        after
      }))
    )
      return '用户已拒绝更新图谱'
    signal.throwIfAborted()
    if (this.graph().revision !== original.revision) throw new Error('图谱版本已改变，请重新读取')
    atomic(join(this.directory, 'graph.json'), after + '\n')
    atomic(join(this.directory, 'components.md'), componentMarkdown(next))
    return (
      '已保存图谱 r' +
      next.revision +
      '，' +
      next.nodes.length +
      ' 个节点、' +
      next.edges.length +
      ' 条关系，已同步 components.md。'
    )
  }
  async analyze(approve: Approval, signal: AbortSignal) {
    const g = this.graph(),
      found = await scanProject(this.root, signal)
    const nodes = new Map(found.nodes.filter((n) => !g.hiddenNodes?.includes(n.id)).map((n) => [n.id, n]))
    for (const n of g.nodes.filter((n) => n.manual)) nodes.set(n.id, n)
    const edges = new Map(
      [...found.edges, ...g.edges.filter((e) => e.manual)]
        .filter((e) => nodes.has(e.from) && nodes.has(e.to) && !g.hiddenEdges?.includes(edgeKey(e)))
        .map((e) => [edgeKey(e), e])
    )
    return this.commit(
      g,
      { ...g, nodes: [...nodes.values()], edges: [...edges.values()], coverage: found.coverage },
      approve,
      signal
    )
  }
  async patch(p: GraphPatch, approve: Approval, signal: AbortSignal) {
    const g = this.graph()
    if (p.baseRevision !== g.revision) throw new Error('图谱版本过期，请先读取当前 revision')
    const nodes = new Map(g.nodes.map((n) => [n.id, n])),
      edges = new Map(g.edges.map((e) => [edgeKey(e), e]))
    const hiddenNodes = new Set(g.hiddenNodes),
      hiddenEdges = new Set(g.hiddenEdges)
    for (const id of p.removeNodes ?? []) {
      nodes.delete(id)
      hiddenNodes.add(id)
    }
    for (const change of p.nodes ?? []) {
      const n = { ...nodes.get(change.id), ...change, manual: true } as GraphNode
      checkNode(n)
      nodes.set(n.id, n)
      hiddenNodes.delete(n.id)
    }
    for (const e of p.removeEdges ?? []) {
      edges.delete(edgeKey(e))
      hiddenEdges.add(edgeKey(e))
    }
    for (const e of p.edges ?? []) {
      if (
        !nodes.has(e.from) ||
        !nodes.has(e.to) ||
        typeof e.relation !== 'string' ||
        !e.relation ||
        typeof e.evidence !== 'string'
      )
        throw new Error('关系端点或证据无效')
      edges.set(edgeKey(e), { ...e, manual: true })
      hiddenEdges.delete(edgeKey(e))
    }
    return this.commit(
      g,
      {
        ...g,
        nodes: [...nodes.values()],
        edges: [...edges.values()].filter((e) => nodes.has(e.from) && nodes.has(e.to)),
        hiddenNodes: [...hiddenNodes],
        hiddenEdges: [...hiddenEdges]
      },
      approve,
      signal
    )
  }
}
