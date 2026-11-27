import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, writeFile, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron as electron } from 'playwright-core'

const base = await realpath(await mkdtemp(join(tmpdir(), 'knomi-workbench-'))),
  home = join(base, 'profile')
await mkdir(home)
const project = process.env.KNOMI_REFERENCE_PROJECT
  ? await realpath(process.env.KNOMI_REFERENCE_PROJECT)
  : join(base, 'source')
if (!process.env.KNOMI_REFERENCE_PROJECT) {
  await mkdir(project)
  await writeFile(join(project, 'package.json'), '{"main":"index.ts","dependencies":{"library":"1"}}')
  await writeFile(join(project, 'index.ts'), "import 'library'")
}
const skill = join(base, 'review.md'),
  note = join(base, 'review-notes.md')
await writeFile(
  skill,
  '---\nname: review-notes\ndescription: 提取文档的待确认事项\n---\n按组件整理未解决的问题。'
)
await writeFile(note, '# 项目资料测试\n\n来自附加目录的笔记')
const server = createServer((_req, res) => {
  res.setHeader('content-type', 'text/html')
  res.end('<title>knomi test page</title><p>local browser test</p>')
})
await new Promise((done, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', done)
})
const env = { ...process.env, KNOMI_HOME: home }
delete env.ELECTRON_RUN_AS_NODE
const launch = () =>
  electron.launch({
    args: process.env.KNOMI_TEST_EXECUTABLE ? [] : ['.'],
    ...(process.env.KNOMI_TEST_EXECUTABLE ? { executablePath: process.env.KNOMI_TEST_EXECUTABLE } : {}),
    env,
    timeout: 30000
  })
let app, win
const errors = []
async function start() {
  app = await launch()
  win = await app.firstWindow()
  win.setDefaultTimeout(8000)
  win.on('pageerror', (e) => errors.push(e.message))
  await win.locator('nav').waitFor()
  await app.evaluate(
    ({ dialog }, options) => {
      dialog.showOpenDialog = async (...args) => {
        const o = args.at(-1)
        const path = o.properties.includes('openDirectory')
          ? options.project
          : o.title.includes('Skill')
            ? options.skill
            : options.note
        return { canceled: false, filePaths: [path] }
      }
    },
    { project, skill, note }
  )
}
const button = (name) => win.getByRole('button', { name, exact: true })
const state = () => win.evaluate(() => window.knomi.state())
async function settled(check) {
  const end = Date.now() + 20000
  while (Date.now() < end) {
    const s = await state()
    if (check(s)) return s
    await delay(50)
  }
  throw new Error('Timed out waiting for workbench state')
}
async function shot(name) {
  if (process.env.KNOMI_EVIDENCE_DIR) {
    await mkdir(process.env.KNOMI_EVIDENCE_DIR, { recursive: true })
    await win.screenshot({ path: join(process.env.KNOMI_EVIDENCE_DIR, name), scale: 'css' })
  }
}
try {
  await start()
  await button('选择工作区').click()
  await settled((s) => s.workspace === project)
  await button('Skills').click()
  await button('导入 Markdown').click()
  await win.getByRole('button', { name: 'review-notes', exact: true }).waitFor()
  await shot('v02-skills.png')
  await win
    .locator('.skill-card')
    .filter({ hasText: 'review-notes' })
    .getByRole('button', { name: '用于对话' })
    .click()
  await win.locator('.attachment-strip').getByText('review-notes').waitFor()
  await win.getByTitle('移除 Skill').click()
  await button('梳理项目结构').click()
  await win.locator('.attachment-strip').getByText('map-project').waitFor()
  await win.getByLabel('执行权限').selectOption('assist')
  await button('发送').click()
  const s = await settled((s) => s.selected && !s.busy && s.messages.at(-1)?.state === 'done')
  assert.ok(s.messages.some((m) => m.role === 'tool' && m.text.includes('已保存图谱')))
  await button('折叠快捷工具').click()
  await button('展开快捷工具').waitFor()
  assert.equal(await button('梳理项目结构').count(), 0)
  await button('展开快捷工具').click()
  await button('项目知识图谱').click()
  await win.locator('.react-flow__node').first().waitFor()
  const lib = await win.evaluate(() => window.knomi.library())
  assert.ok(lib.directory.startsWith(home) && !lib.directory.startsWith(project))
  assert.ok(lib.graph.nodes.some((n) => n.kind === 'entry') && lib.graph.edges.length)
  if (process.env.KNOMI_REFERENCE_PROJECT)
    assert.ok(lib.graph.nodes.some((n) => n.id === 'entry:mods/diff/hooks/register.ts'))
  const viewport = win.locator('.react-flow__viewport'),
    startTransform = await viewport.getAttribute('style')
  await win.locator('.react-flow__controls-zoomin').click()
  await delay(250)
  assert.notEqual(await viewport.getAttribute('style'), startTransform)
  const stage = await win.locator('.graph-stage').boundingBox()
  const x = stage.x + 15,
    y = stage.y + 40
  const beforePan = await viewport.getAttribute('style')
  await win.mouse.move(x, y)
  await win.mouse.down()
  await win.mouse.move(x + 70, y + 35, { steps: 8 })
  await win.mouse.up()
  assert.notEqual(await viewport.getAttribute('style'), beforePan)
  if (process.env.KNOMI_REFERENCE_PROJECT)
    await win.getByLabel('定位图谱节点').selectOption('component:mods/diff')
  await delay(250)
  await shot('v02-project.png')
  console.log(
    'PASS · 项目',
    basename(project),
    '·',
    lib.graph.nodes.length,
    '节点 /',
    lib.graph.edges.length,
    '关系，画布可缩放平移'
  )
  await button('收起详情').click()
  await button('项目附加文件').click()
  await button('导入附加文件').click()
  await win.locator('.tree').getByRole('button', { name: 'review-notes.md' }).click()
  await win.locator('.file-reader').getByText('来自附加目录的笔记').waitFor()
  await button('收起文件导航').click()
  await button('收起详情').click()
  await button('添加文件或 Skill').click()
  await button('添加文件').click()
  await win.getByTitle('移除 review-notes.md').waitFor()
  await win.locator('.composer-frame textarea').evaluate((el) => {
    const drop = new DataTransfer()
    drop.items.add(new File(['拖入文本'], 'dropped.txt', { type: 'text/plain' }))
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: drop, bubbles: true, cancelable: true }))
  })
  await win.getByTitle('移除 dropped.txt').waitFor()
  await win.locator('.composer-frame textarea').evaluate((el) => {
    const data = new DataTransfer()
    const bytes = Uint8Array.from(
      atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO82jhAAAAAASUVORK5CYII='),
      (c) => c.charCodeAt(0)
    )
    data.items.add(new File([bytes], 'clipboard.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await win.getByTitle('移除 clipboard.png').waitFor()
  await button('发送').click()
  await settled((s) => !s.busy && s.messages.some((m) => m.attachments?.length === 3))
  console.log('PASS · Markdown Skill、折叠工具、附加目录预览、选择 / 拖放 / 粘贴附件')
  await button('定时任务').click()
  await button('新建任务').click()
  await win.getByLabel('任务名称').fill('桌面测试')
  await win.getByLabel('任务内容').fill('你好')
  await button('保存任务').click()
  await button('立即运行').click()
  await settled((s) => s.schedules[0]?.status === '已完成')
  await button('查看结果').click()
  await win.locator('.assistant .prose').first().waitFor()
  await button('浏览器').click()
  const browser=win.locator('.browser-inspector')
  await browser.waitFor()
  assert.equal(app.windows().length,1)
  const bounds=await browser.boundingBox(),chat=await win.locator('.chat-column').boundingBox()
  assert.ok(bounds.x>=chat.x+chat.width-1&&chat.width>180)
  await browser.getByRole('textbox', { name: '网址' }).fill('http://127.0.0.1:' + server.address().port)
  await browser.getByRole('button', { name: '前往' }).click()
  let isolated = false
  for (let i = 0; i < 100 && !isolated; i++) {
    isolated = await app.evaluate(async ({ webContents }) => {
      const guest = webContents.getAllWebContents().find((w) => w.getURL().startsWith('http://127.0.0.1:'))
      return guest
        ? guest.executeJavaScript(
            'document.title==="knomi test page" && window.knomi===undefined && window.require===undefined'
          )
        : false
    })
    await delay(30)
  }
  assert.ok(isolated)
  await button('收起浏览器').click()
  await button('Skills').click()
  await button('卸载 review-notes').click()
  await settled((s) => s.skills.length === 1)
  await app.close()
  await start()
  assert.equal((await state()).schedules.length, 1)
  const restored = await win.evaluate(() => window.knomi.library())
  assert.equal(restored.graph.revision, lib.graph.revision)
  assert.equal(restored.directory, lib.directory)
  assert.ok(restored.files.some((f) => f.path === 'files/review-notes.md'))
  assert.deepEqual(errors, [])
  console.log('PASS · 定时任务、隔离浏览器、Skill 卸载与项目资料重启恢复')
} catch (e) {
  console.error(
    'Test surface:',
    await win
      ?.locator('body')
      .innerText()
      .catch(() => '')
  )
  throw e
} finally {
  await app?.close().catch(() => {})
  await new Promise((done) => server.close(done))
}
