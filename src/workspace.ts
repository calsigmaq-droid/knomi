import { randomUUID } from 'node:crypto'
import { lstat, open, readdir, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { Approval } from './types.js'

function definition(name: string, description: string, fields: Record<string,string>, required: string[]) {
  const properties = Object.fromEntries(Object.entries(fields).map(([key,desc]) => [key,{ type: 'string', description: desc }]))
  return { type: 'function', function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } } }
}
const textSchema={type:'string'},stringList={type:'array',items:textSchema}
const edgeSchema={type:'object',required:['from','to','relation','evidence'],
  properties:{from:textSchema,to:textSchema,relation:textSchema,evidence:textSchema},additionalProperties:false}
export const toolDefinitions = [
  definition('list_files','List immediate children of a workspace directory.',{ path: 'Relative directory, default .' },[]),
  definition('read_file','Read a UTF-8 text file up to 64 KiB.',{ path: 'Relative filename' },['path']),
  definition('write_file','Propose creating or updating a UTF-8 file under the selected workspace.',{ path: 'Relative filename', content: 'Complete new content' },['path','content']),
  definition('read_project_graph','Read the current graph. Supply id for full node details, or omit it for the index.',{id:'Optional node ID'},[]),
  {type:'function',function:{name:'update_project_graph',description:'Patch the existing project graph at its current revision. For existing nodes provide only changed fields. New nodes require label, kind, description and evidence.',
    parameters:{type:'object',required:['baseRevision'],additionalProperties:false,properties:{baseRevision:{type:'integer'},
      nodes:{type:'array',items:{type:'object',required:['id'],additionalProperties:false,properties:{id:textSchema,label:textSchema,kind:{type:'string',enum:['project','component','entry','dependency']},
        description:textSchema,evidence:stringList,note:textSchema}}},edges:{type:'array',items:edgeSchema},removeNodes:stringList,removeEdges:{type:'array',items:edgeSchema}}}}},
  definition('read_project_note','Read a project companion file.',{path:'components.md or a path in files/'},['path']),
  definition('write_project_note','Save a Markdown note in the project companion directory.',{path:'files/name.md',content:'Markdown text'},['path','content'])
]
const limit = 65536
const ignored = (name: string) => ['.git','.knomi','node_modules'].includes(name) || /^\.env(?:\.|$)/i.test(name)
function inside(base: string, target: string) {
  const rel = relative(base,target)
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
}
async function textFile(file: string) {
  const handle = await open(file,'r')
  try {
    const meta = await handle.stat()
    if (!meta.isFile() || meta.size > limit) throw new Error('只支持 64 KiB 以内的文本文件')
    const bytes = await handle.readFile()
    if (bytes.length > limit || bytes.includes(0)) throw new Error('文件不是受支持的文本')
    return new TextDecoder('utf-8',{ fatal: true, ignoreBOM: true }).decode(bytes)
  } finally { await handle.close() }
}

export class Workspace {
  constructor(readonly root: string, private protectedDir: string) {}
  private async resolvePath(path: string, allowMissing: boolean) {
    if (!path || isAbsolute(path) || path.includes('\0') || path.split(/[/\\]/).some(p => p === '..' || ignored(p))) throw new Error('仅可访问所选工作区内的相对路径')
    const full = resolve(this.root,path)
    if (!inside(this.root,full) || inside(this.protectedDir,full)) throw new Error('此路径不可用')
    // Check each component, including the workspace selected before a possible rename.
    let current = this.root
    if (await realpath(current) !== current) throw new Error('工作区路径已改变，请重新选择')
    for (const name of relative(this.root,full).split(sep).filter(Boolean)) {
      current = join(current,name)
      try {
        if ((await lstat(current)).isSymbolicLink()) throw new Error('请选择实际文件，链接不可访问')
      } catch (error) {
        if (!(allowMissing && current === full && (error as NodeJS.ErrnoException).code === 'ENOENT')) throw error
      }
    }
    return full
  }
  async list(path = '.') {
    const dir = await this.resolvePath(path,false)
    const files = (await readdir(dir,{ withFileTypes: true })).filter(f =>
      !ignored(f.name) && !inside(this.protectedDir,join(dir,f.name)) && (f.isDirectory() || f.isFile()))
    files.sort((a,b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
    return files.slice(0,200).map(f => f.name + (f.isDirectory() ? '/' : '')).join('\n') + (files.length > 200 ? '\n…（其余省略）' : '')
  }
  async read(path: string) { return textFile(await this.resolvePath(path,false)) }
  async instructions() {
    try { return (await this.read('KNOMI.md')).slice(0,8000) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''; throw error }
  }
  async run(name: string, input: unknown, approve: Approval, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted()
    if (!input || typeof input !== 'object') throw new Error('工具参数格式错误')
    const { path, content } = input as { path?: string; content?: string }
    if (name === 'list_files') return this.list(path)
    if (typeof path !== 'string') throw new Error('缺少文件路径')
    if (name === 'read_file') return this.read(path)
    if (name !== 'write_file') throw new Error('未知工具')
    if (typeof content !== 'string' || Buffer.byteLength(content) > limit) throw new Error('修改内容须在 64 KiB 以内')
    const file = await this.resolvePath(path,true)
    const previous = async () => {
      try { return await textFile(file) }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
    }
    const before = await previous()
    if (before === content) return '文件内容已相同'
    if (!await approve({ path, before, after: content })) return '用户已拒绝此次修改'
    signal.throwIfAborted()
    await this.resolvePath(path,true)
    if (before !== await previous()) throw new Error('预览后文件已改变，请重新读取')
    if (before === null) await writeFile(file,content,{ flag: 'wx' })
    else {
      const temp = join(dirname(file),'.' + basename(file) + '.' + randomUUID() + '.tmp')
      try {
        await writeFile(temp,content,{ flag: 'wx', mode: (await stat(file)).mode })
        await rename(temp,file)
      } finally { await unlink(temp).catch(() => undefined) }
    }
    return '已保存 ' + path
  }
}
