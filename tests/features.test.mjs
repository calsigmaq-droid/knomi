import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, realpath, symlink, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { ProjectLibrary } from '../dist/library.js'
import { Desktop } from '../dist/desktop.js'
import { Store } from '../dist/store.js'
import { Skills } from '../dist/skills.js'
import { Schedules, nextOccurrence } from '../dist/schedules.js'
import { message } from '../dist/agent.js'
import { fromBytes, fromPath, validateAttachments } from '../dist/attachments.js'
import { userContent, prepareContext, tokenCost } from '../dist/context.js'
import { encodeArchive, decodeArchive } from '../dist/archive.js'

async function fixture() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'knomi-v02-')))
  const project = join(base, 'source'),
    data = join(base, 'agent')
  await mkdir(project)
  await mkdir(data)
  await mkdir(join(project, 'src'))
  await writeFile(
    join(project, 'package.json'),
    JSON.stringify({ name: 'sample', main: 'src/index.ts', dependencies: { yaml: '2' } })
  )
  await writeFile(join(project, 'src/index.ts'), "import {parse} from 'yaml'; export const load=parse")
  return { project, data }
}
const signal = new AbortController().signal
const yes = async () => true
test('graph lifetime: one canonical project, revision merge, hooks/entries, durable edits, Markdown repair and rejection', async () => {
  const { project, data } = await fixture(),
    lib = new ProjectLibrary(data, project)
  assert.ok(!lib.directory.startsWith(project))
  assert.equal(lib.graph().revision, 0)
  await lib.analyze(yes, signal)
  const first = lib.graph(),
    entry = first.nodes.find((n) => n.id === 'entry:src/index.ts')
  assert.ok(entry)
  assert.ok(first.edges.some((e) => e.from === entry.id && e.to === 'dep:yaml'))
  await lib.analyze(yes, signal)
  assert.equal(lib.graph().revision, first.revision)
  await lib.patch(
    { baseRevision: first.revision, nodes: [{ ...entry, note: '手工确认：读取配置' }] },
    yes,
    signal
  )
  await lib.analyze(yes, signal)
  assert.equal(lib.graph().nodes.find((n) => n.id === entry.id).note, '手工确认：读取配置')
  await assert.rejects(lib.patch({ baseRevision: 1, nodes: [] }, yes, signal), /过期/)
  const version = lib.graph().revision
  await lib.patch({ baseRevision: version, removeNodes: [entry.id] }, async () => false, signal)
  assert.equal(lib.graph().revision, version)
  await unlink(join(lib.directory, 'components.md'))
  new ProjectLibrary(data, project).graph()
  assert.match(lib.read('components.md'), /手工确认/)
  if (process.platform !== 'win32') {
    const alias = project + '-link'
    await symlink(project, alias)
    assert.equal(new ProjectLibrary(data, alias).directory, lib.directory)
    await symlink(join(project, 'package.json'), join(lib.directory, 'files', 'link.md'))
    assert.throws(() => lib.read('files/link.md'), /链接/)
  }
  assert.throws(() => lib.read('../history.sqlite'))
  assert.throws(() => new ProjectLibrary(join(project, 'data'), project), /工程之外/)
})
test('import plain Markdown and YAML Skill, replace by stable identity, uninstall and protect builtin', () => {
  const store = new Store(':memory:'),
    skills = new Skills(store)
  const a = skills.install('x.md', '# 检查接口\n\n输出类型差异')
  assert.equal(a.name, '检查接口')
  const b = skills.install('s.md', '---\nname: lint\ndescription: |\n  核对契约\n---\n正文')
  assert.equal(skills.install('other.md', '---\nname: lint\n---\n更新正文').id, b.id)
  assert.equal(skills.list().length, 3)
  skills.remove(b.id)
  assert.equal(skills.list().length, 2)
  assert.throws(() => skills.remove('map-project'))
  store.close()
})
test('attachments: text, folder, image payload, binary metadata and portable Markdown round trip', async () => {
  const { project, data } = await fixture(),
    store = new Store(':memory:')
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO82jhAAAAAASUVORK5CYII=',
    'base64'
  )
  const files = validateAttachments([
    fromBytes('a.txt', Buffer.from('事实')),
    fromBytes('a.png', png),
    fromBytes('x.bin', Buffer.from([0, 255])),
    await fromPath(project, data)
  ])
  assert.match(files.at(-1).data, /src\/index.ts/)
  const wire = userContent('看图', files, true)
  assert.ok(
    wire.content.some((p) => p.type === 'image_url' && p.image_url.url.endsWith(png.toString('base64')))
  )
  assert.throws(() => userContent('看图', files, false), /图片/)
  assert.throws(() => validateAttachments([{ ...files[1], size: 1 }]), /不符/)
  const s = store.createSession('me', '迁移', 'demo')
  store.putMessage('me', s.id, { ...message('t', 1, 0, 'user', '附件'), attachments: files, skill: 'test' })
  const archive = decodeArchive(encodeArchive(store.archive('me', 'session', s.id), 'md'))
  store.addProfile({ id: 'other', name: 'other' })
  store.import(archive, 'other', 'merge')
  assert.deepEqual(store.messages('other', s.id)[0].attachments, files)
  store.close()
})
test('context compression persists a covered prefix, invalidates on edits, and bounds each call without orphan tool results', () => {
  const history = []
  for (let i = 0; i < 35; i++)
    history.push(
      message('t' + i, i, 0, 'user', '约定' + i + ': ' + '编写组件说明'.repeat(60)),
      message('t' + i, i, 1, 'assistant', '完成模块 ' + i + ' ' + '保留入口和依赖'.repeat(65))
    )
  const active = [{ role: 'user', content: '继续' }]
  const first = prepareContext('knomi', history, active, 4096, true)
  assert.ok(first.info.covered > 0 && first.info.summary)
  assert.ok(first.info.used + first.info.reserve <= 4096)
  assert.equal(first.messages.at(-1).content, '继续')
  assert.deepEqual(prepareContext('knomi', history, active, 4096, true, first.info).info, first.info)
  history[0].text = '已更正'
  assert.notEqual(
    prepareContext('knomi', history, active, 4096, true, first.info).info.signature,
    first.info.signature
  )
  const tools = [
    ...active,
    {
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'x', type: 'function', function: { name: 'read_file', arguments: '{}' } }]
    },
    { role: 'tool', tool_call_id: 'x', content: '结果'.repeat(20000) }
  ]
  const next = prepareContext('knomi', [], tools, 4096, true)
  assert.ok(next.info.used + next.info.reserve <= 4096)
  assert.equal(next.messages.at(-1).tool_call_id, 'x')
  assert.throws(
    () => prepareContext('knomi', [], [{ role: 'user', content: '大'.repeat(30000) }], 4096, true),
    /预算/
  )
})
test('authorization: ask gates graph writes, assist gates source changes, full executes scoped changes', async () => {
  const { project, data } = await fixture(),
    desktop = new Desktop(data, { emit() {}, chooseFolder: async () => project })
  await desktop.act({ type: 'workspace' })
  async function waitFor(check) {
    for (let i = 0; i < 400; i++) {
      const s = desktop.state()
      if (check(s)) return s
      await delay(10)
    }
    throw Error('timeout')
  }
  await desktop.act({ type: 'send', text: '梳理工程', skill: 'map-project' })
  let s = await waitFor((s) => s.approval)
  assert.equal(s.approval.scope, 'library')
  await desktop.act({ type: 'approve', id: s.approval.id, allow: false })
  await waitFor((s) => !s.busy)
  assert.equal(desktop.library().graph().revision, 0)
  await desktop.act({ type: 'permission', value: 'assist' })
  await desktop.act({ type: 'send', text: '梳理工程', skill: 'map-project' })
  await waitFor((s) => !s.busy)
  assert.equal(desktop.library().graph().revision, 1)
  await desktop.act({ type: 'send', text: '示例写入' })
  s = await waitFor((s) => s.approval)
  await desktop.act({ type: 'approve', id: s.approval.id, allow: false })
  await waitFor((s) => !s.busy)
  await desktop.act({ type: 'permission', value: 'full' })
  await desktop.act({ type: 'send', text: '示例写入' })
  await waitFor((s) => !s.busy)
  assert.match(await readFile(join(project, 'knomi-example.txt'), 'utf8'), /knomi/)
  desktop.store.close()
})
test('scheduler catches up once, preserves selected conversation, records output and prevents repeated due dispatch', async () => {
  const { data } = await fixture(),
    desktop = new Desktop(data, { emit() {} })
  const task = {
    name: '复核',
    prompt: '你好',
    model: 'demo',
    permission: 'ask',
    frequency: 'once',
    next: Date.now() - 1000,
    minutes: 10
  }
  await desktop.act({ type: 'saveSchedule', task })
  desktop.schedules.tick()
  desktop.schedules.tick()
  for (let i = 0; i < 100 && desktop.state().schedules[0].status === '运行中'; i++) await delay(20)
  const s = desktop.state()
  assert.equal(s.schedules[0].status, '已完成')
  assert.equal(s.selected, '')
  assert.equal(s.sessions.length, 1)
  assert.ok(
    desktop.store
      .messages('me', s.schedules[0].session)
      .some((m) => m.role === 'assistant' && m.state === 'done')
  )
  desktop.schedules.tick()
  assert.equal(desktop.state().sessions.length, 1)
  assert.ok(nextOccurrence({ ...task, frequency: 'interval' }, Date.now() + 3600000) > Date.now() + 3600000)
  desktop.store.close()
})

test('normal chat carries Skill and image, compacts old turns, and patches the existing graph through matched tool results', async (t) => {
  const { project, data } = await fixture(),
    desktop = new Desktop(data, { emit() {}, chooseFolder: async () => project })
  t.after(() => desktop.store.close())
  await desktop.act({ type: 'workspace' })
  await desktop.library().analyze(yes, signal)
  const imported = desktop.skills.install('s.md', '# Example Skill\n\nKeep the audit-note field.')
  await desktop.act({
    type: 'saveModel',
    config: {
      id: 'fixture',
      model: 'fixture-vision',
      baseURL: 'http://127.0.0.1:9000/v1',
      apiKey: '',
      vision: true,
      contextWindow: 16384
    }
  })
  const prior = desktop.store.createSession('me', '既有会话', 'fixture')
  await desktop.act({ type: 'open', id: prior.id })
  await desktop.act({ type: 'workspace' })
  await desktop.act({ type: 'permission', value: 'assist' })
  for (let i = 0; i < 58; i++) {
    desktop.store.putMessage(
      'me',
      prior.id,
      message('t' + i, i, 0, 'user', '问题 ' + i + ' ' + '应用入口'.repeat(105))
    )
    desktop.store.putMessage(
      'me',
      prior.id,
      message('t' + i, i, 1, 'assistant', '处理完毕 ' + '模块依赖'.repeat(110))
    )
  }
  let summaries = 0,
    imageRequests = 0,
    sawUpdate = false
  const event = (delta, finish_reason) =>
    'data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\n\n' + 'data: [DONE]\n\n'
  const call = (id, name, args) =>
    event(
      {
        tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }]
      },
      'tool_calls'
    )
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const req = JSON.parse(options.body),
      first = req.messages[0].content,
      last = req.messages.at(-1)
    let stream
    if (first.startsWith('Summarize historical')) {
      summaries++
      stream = event({ content: '保留工程入口和已有模块分析。' }, 'stop')
    } else {
      assert.match(first, /graph\.json/)
      assert.ok(req.max_tokens > 0)
      if (req.messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url')))
        imageRequests++
      if (last.role === 'user' && last.content === '上张图片')
        stream = event({ content: '看到了上一轮的图片。' }, 'stop')
      else if (last.role === 'user') {
        assert.match(first, /Keep the audit-note/)
        stream = call('lookup', 'read_project_graph', { id: 'entry:src/index.ts' })
      } else if (last.tool_call_id === 'lookup') {
        const g = JSON.parse(last.content)
        stream = call('change', 'update_project_graph', {
          baseRevision: g.revision,
          nodes: [{ id: g.node.id, note: '用户经对话补充' }]
        })
      } else {
        assert.equal(last.tool_call_id, 'change')
        sawUpdate = true
        stream = event({ content: '说明已更新。' }, 'stop')
      }
    }
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })
  })
  const image = fromBytes('sample.png', Buffer.from('89504e470d0a1a0a', 'hex'))
  await desktop.act({ type: 'send', text: '参考图片补充入口说明', attachments: [image], skill: imported.id })
  const idle = async () => {
    for (let i = 0; i < 200; i++) {
      if (!desktop.state().busy) return
      await delay(10)
    }
    throw Error('chat timeout')
  }
  await idle()
  assert.ok(sawUpdate && summaries > 0)
  assert.equal(
    desktop
      .library()
      .graph()
      .nodes.find((n) => n.id === 'entry:src/index.ts').note,
    '用户经对话补充'
  )
  assert.equal(desktop.state().context.method, 'model')
  const count = imageRequests
  await desktop.act({ type: 'send', text: '上张图片' })
  await idle()
  assert.ok(imageRequests > count)
  assert.match(desktop.state().messages.at(-1).text, /上一轮/)
})
