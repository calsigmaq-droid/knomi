import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, writeFile, realpath, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron as electron } from 'playwright-core'
import { ProjectLibrary } from '../dist/library.js'

const base = await realpath(await mkdtemp(join(tmpdir(), 'knomi-layout-'))),
  home = join(base, 'profile')
await mkdir(home)
const project = process.env.KNOMI_SHOWCASE_PROJECT
  ? await realpath(process.env.KNOMI_SHOWCASE_PROJECT)
  : join(base, 'notebook')
if (!process.env.KNOMI_SHOWCASE_PROJECT) {
  await mkdir(project)
  await mkdir(join(project, 'src'))
  await writeFile(join(project, 'package.json'), JSON.stringify({ name: 'notebook', main: 'src/main.ts' }))
  await writeFile(
    join(project, 'src/main.ts'),
    'export function remember(note:string) { return note.trim() }\n'
  )
}
const memory = '修改归档格式时，保留旧会话的导入路径。涉及工程文件写入，先展示变更预览。'
let waiting = false,
  release
const gate = new Promise((resolve) => {
  release = resolve
})
const server = createServer(async (req, res) => {
  if (req.method === 'GET') {
    res.setHeader('content-type', 'text/html')
    res.end('<title>knomi browser check</title><p>Workspace preview</p>')
    return
  }
  let data = ''
  for await (const c of req) data += c
  const body = JSON.parse(data)
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const chunk = (delta, finish_reason = null) =>
    res.write('data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\n\n')
  if (body.messages.at(-1)?.role === 'user') {
    chunk({ reasoning_summary: '核对入口声明和已有索引，按证据顺序读取。' })
    chunk({ content: '先检查目录，再整理结果。' })
    chunk(
      {
        tool_calls: Array.from({ length: 18 }, (_, i) => ({
          index: i,
          id: 'call-' + i,
          type: 'function',
          function: { name: 'list_files', arguments: '{"path":"."}' }
        }))
      },
      'tool_calls'
    )
  } else {
    chunk({ reasoning_summary: '已获得目录清单，正在整理对话结果。' })
    waiting = true
    await gate
    chunk({ content: '目录检查完成，已保留工具记录。' }, 'stop')
    res.write('data: {"choices":[],"usage":{"prompt_tokens":3220,"completion_tokens":80}}\n\n')
  }
  res.end('data: [DONE]\n\n')
})
await new Promise((done, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', done)
})
const env = { ...process.env, KNOMI_HOME: home }
delete env.ELECTRON_RUN_AS_NODE
let app, win
const errors = []
const start = async () => {
  const executablePath = process.env.KNOMI_TEST_EXECUTABLE
  app = await electron.launch({
    args: executablePath ? [] : ['.'],
    ...(executablePath ? { executablePath } : {}),
    env,
    timeout: 25000
  })
  win = await app.firstWindow()
  win.setDefaultTimeout(10000)
  win.on('pageerror', (e) => errors.push(e.message))
  await win.getByRole('meter').waitFor()
  await app.evaluate(({ dialog }, directory) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] })
  }, project)
}
const button = (name) => win.getByRole('button', { name, exact: true })
const state = () => win.evaluate(() => window.knomi.state())
async function eventually(check) {
  for (let i = 0; i < 400; i++) {
    if (await check()) return
    await delay(35)
  }
  throw Error('Window did not reach expected state')
}
const settle = () =>
  eventually(async () => {
    const s = await state()
    return s.selected && !s.busy
  })
async function shot(file, surface = win) {
  if (!process.env.KNOMI_EVIDENCE_DIR) return
  await mkdir(process.env.KNOMI_EVIDENCE_DIR, { recursive: true })
  await surface.screenshot({ path: join(process.env.KNOMI_EVIDENCE_DIR, file), scale: 'css' })
}
async function resize(name, delta) {
  const bar = win.getByRole('separator', { name }),
    box = await bar.boundingBox(),
    x = box.x + 3,
    y = box.y + box.height * 0.31
  await win.mouse.move(x, y)
  await win.mouse.down()
  await win.mouse.move(x + delta, y, { steps: 10 })
  await win.mouse.up()
}
async function zoom(key, guest = false) {
  await app.evaluate(
    ({ BrowserWindow, webContents }, { key, guest, mod }) => {
      const wc = guest
        ? webContents.getAllWebContents().find((w) => w.getURL().startsWith('http://127.0.0.1:'))
        : BrowserWindow.getAllWindows()[0].webContents
      if (!wc) throw Error('No focused web surface')
      wc.focus()
      wc.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers: [mod] })
      wc.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers: [mod] })
    },
    { key, guest, mod: process.platform === 'darwin' ? 'meta' : 'control' }
  )
}
try {
  await start()
  assert.equal(await win.getByRole('meter').getAttribute('aria-valuemax'), '300000')
  const side = await win.locator('aside').boundingBox()
  await resize('调整侧栏宽度', 42)
  await eventually(async () => Math.abs((await state()).settings.sidebarWidth - side.width - 42) <= 2)
  await zoom('=')
  await eventually(async () => (await state()).settings.zoom === 110)
  await zoom('-')
  await eventually(async () => (await state()).settings.zoom === 100)
  await button('浏览器').click()
  await win.getByRole('textbox', { name: '网址' }).fill('http://127.0.0.1:' + server.address().port)
  await button('前往').click()
  await eventually(async () => !!(await win.evaluate(() => window.knomi.browser({ type: 'state' }))).title)
  await zoom('=', true)
  await eventually(async () => (await state()).settings.zoom === 110)
  await zoom('0', true)
  await eventually(async () => (await state()).settings.zoom === 100)
  const before = await win.locator('.browser-inspector').boundingBox()
  await resize('调整详情面板宽度', -57)
  await eventually(async () => Math.abs((await state()).settings.detailWidth - before.width - 57) <= 2)
  const sizes = (await state()).settings
  await button('收起浏览器').click()
  await button('选择工作区').click()
  await eventually(async () => (await state()).workspace === project)
  await button('记忆').click()
  await win.locator('dialog textarea').fill(memory)
  await button('保存记忆').click()
  await win.locator('dialog').waitFor({ state: 'hidden' })
  await button('梳理项目结构').click()
  await win.getByLabel('执行权限').selectOption('assist')
  await button('发送').click()
  await settle()
  await button('项目知识图谱').click()
  await win.locator('.react-flow__node').first().waitFor()
  const lib = await win.evaluate(() => window.knomi.library())
  if (lib.graph.nodes.some((n) => n.id === 'entry:src/main.ts'))
    await win.getByLabel('定位图谱节点').selectOption('entry:src/main.ts')
  await delay(250)
  await shot('readme-project.png')
  await button('收起详情').click()
  await button('记忆').click()
  await win.locator('dialog textarea').waitFor()
  await shot('readme-memory.png', win.locator('dialog'))
  await button('关闭').click()
  await button('聊天记录').click()
  await win.locator('dialog').waitFor()
  await shot('readme-history.png', win.locator('dialog'))
  await button('关闭').click()
  await button('打开模型设置').click()
  await win.getByRole('combobox', { name: '模型配置', exact: true }).selectOption('+')
  assert.equal(await win.getByLabel('上下文窗口（tokens）').inputValue(), '300000')
  await win.getByLabel('配置名称').fill('local-test')
  await win.getByLabel('模型 ID').fill('fixture')
  await win.getByLabel('API 地址').fill('http://127.0.0.1:' + server.address().port + '/v1')
  await button('保存并使用').click()
  await win.getByRole('textbox', { name: '给 knomi 发消息' }).fill('核对项目目录并给出结论。')
  await button('发送').click()
  await eventually(() => waiting)
  const active = win.locator('.progress-scroll').last()
  await active.waitFor()
  const metrics = await active.evaluate((el) => [el.clientHeight, el.scrollHeight])
  assert.ok(metrics[1] > metrics[0] && metrics[0] <= 232)
  const pointer = await active.boundingBox()
  await win.mouse.move(pointer.x + 16, pointer.y + 22)
  await win.mouse.wheel(0, -180)
  release()
  await settle()
  await active.waitFor({ state: 'hidden' })
  assert.equal(await win.locator('.assistant .prose').last().innerText(), '目录检查完成，已保留工具记录。')
  await win.locator('.progress-toggle').last().click()
  await win.locator('.progress-scroll').getByText('先检查目录，再整理结果。').waitFor()
  await win.locator('.progress-scroll').getByText('核对入口声明和已有索引，按证据顺序读取。').waitFor()
  const meter = win.getByRole('meter')
  await meter.hover()
  await win.getByRole('tooltip').waitFor()
  assert.equal(await meter.getAttribute('aria-valuenow'), '3300')
  await meter.focus()
  await app.close()
  await start()
  const restored = await state()
  assert.equal(restored.settings.sidebarWidth, sizes.sidebarWidth)
  assert.equal(restored.settings.detailWidth, sizes.detailWidth)
  assert.equal(await win.locator('.progress-scroll').count(), 0)
  assert.equal(await win.getByRole('meter').getAttribute('aria-valuenow'), '3300')
  assert.deepEqual(errors, [])
  if (process.env.KNOMI_EVIDENCE_DIR) {
    await button('设置').click()
    await win.getByLabel('界面语言').selectOption('en')
    await button('Close settings').click()
    await button('New chat').click()
    await button('Choose model').click()
    await button('Local demo').click()
    await button('Map project').click()
    await win.getByLabel('Permissions').selectOption('assist')
    await button('Send').click()
    await settle()
    await button('Project graph').click()
    await win.locator('.react-flow__node').first().waitFor()
    if (lib.graph.nodes.some((n) => n.id === 'entry:src/main.ts'))
      await win.getByLabel('Find graph node').selectOption('entry:src/main.ts')
    await delay(250)
    await shot('readme-project-en.png')
    await button('Close details').click()
    await button('Memory').click()
    await win
      .locator('dialog textarea')
      .fill(
        'When adding an archive field, verify older conversations still import. Preview changes before writing to project files.'
      )
    await button('Save memory').click()
    await win.locator('dialog').waitFor({ state: 'hidden' })
    await button('Memory').click()
    await shot('readme-memory-en.png', win.locator('dialog'))
    await button('Close').click()
    await button('Chat history').click()
    await shot('readme-history-en.png', win.locator('dialog'))
    await button('Close').click()
    const example = join(base, 'claude-code')
    await mkdir(example)
    const library = new ProjectLibrary(home, example)
    await copyFile(
      new URL('../extensions/graphs/claude-code/graph.json', import.meta.url),
      join(library.directory, 'graph.json')
    )
    await app.evaluate(({ dialog }, directory) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] })
    }, example)
    await button('Add project').click()
    await eventually(async () => (await state()).workspace === example)
    await button('Project graph').click()
    await win.getByLabel('Find graph node').selectOption('component:mods/diff')
    await delay(250)
    await shot('readme-graph-detail-en.png', win.locator('.inspector'))
    await button('Settings').click()
    await win.getByLabel('Interface language').selectOption('zh-CN')
    await button('关闭设置').click()
    await win.getByLabel('定位图谱节点').selectOption('component:mods/diff')
    await delay(250)
    await shot('readme-graph-detail.png', win.locator('.inspector'))
  }
  console.log(
    'PASS · whole-window and guest zoom, persistent dividers, 300K ring, bounded live trace, automatic collapse and restored activity'
  )
} finally {
  release()
  await app?.close().catch(() => {})
  await new Promise((done) => server.close(done))
}
