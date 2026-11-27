import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron as electron } from 'playwright-core'

const base = await realpath(await mkdtemp(join(tmpdir(), 'knomi-project-window-')))
const home = join(base, 'profile'),
  a = join(base, 'team-a', 'repo'),
  b = join(base, 'team-b', 'repo')
for (const folder of [home, a, b]) await mkdir(folder, { recursive: true })
await writeFile(join(a, 'untouched.txt'), 'project source')
const env = { ...process.env, KNOMI_HOME: home }
delete env.ELECTRON_RUN_AS_NODE
let app, win
const errors = []
const button = (name) => win.getByRole('button', { name, exact: true })
const dialog = () => win.getByRole('dialog')
const menu = () => win.getByRole('menu')
const editor = () => win.locator('.composer-frame textarea')
const chip = () => win.locator('.workspace-chip')
const project = (path) => win.locator('.project-group').filter({ has: win.getByTitle(path, { exact: true }) })
const state = () => win.evaluate(() => window.knomi.state())
async function wait(check) {
  for (let i = 0; i < 200; i++) {
    const s = await state()
    if (check(s)) return s
    await delay(35)
  }
  throw Error('Window state did not settle')
}
async function pick(path) {
  await app.evaluate(({ dialog }, selected) => {
    dialog.showOpenDialog = async () => ({ canceled: !selected, filePaths: selected ? [selected] : [] })
  }, path)
}
async function launch() {
  const executablePath = process.env.KNOMI_TEST_EXECUTABLE
  app = await electron.launch({
    args: executablePath ? [] : ['.'],
    ...(executablePath ? { executablePath } : {}),
    env,
    timeout: 30000
  })
  win = await app.firstWindow()
  win.setDefaultTimeout(9000)
  win.on('pageerror', (e) => errors.push(e.message))
  await win.locator('.workspace-chip').waitFor()
}
async function send(text) {
  await editor().fill(text)
  await button('发送').click()
  const s = await wait((s) => s.selected && !s.busy && s.messages.at(-1)?.role === 'assistant')
  await win.locator('.conversation article.assistant').last().waitFor()
  return s.selected
}
async function projectAction(path, action) {
  const line = project(path).locator('.project-line')
  await line.hover()
  await line.getByRole('button', { name: '更多项目操作', exact: true }).hover()
  await menu().getByRole('menuitem', { name: action, exact: true }).click()
}
try {
  await launch()
  assert.equal((await state()).workspace, '')
  await pick(a)
  await chip().locator('.folder-picker').click()
  await wait((s) => s.workspace === a && !s.selected)
  await editor().click()
  await editor().fill('保留草稿')
  assert.equal(await chip().locator('.workspace-clear').isVisible(), false)
  await chip().hover()
  const clear = chip().getByRole('button', { name: '解除项目关联' })
  await clear.waitFor()
  const left = await chip().locator('.folder-picker').boundingBox(),
    right = await clear.boundingBox()
  assert.ok(right.x >= left.x + left.width - 1)
  await clear.click()
  await wait((s) => !s.workspace)
  assert.equal(await editor().inputValue(), '保留草稿')
  const loose = await send('未关联的独立会话')
  assert.equal(await win.locator('.project-chats [data-session-id="' + loose + '"]').count(), 0)
  assert.ok(await win.locator('.history > .session-row[data-session-id="' + loose + '"]').isVisible())
  await project(a)
    .getByRole('button', { name: /项目内新建对话/ })
    .click()
  await wait((s) => !s.selected && s.workspace === a)
  assert.equal(await chip().locator('.workspace-clear').count(), 1)
  const old = await send('A 工程讨论')
  await chip().hover()
  assert.equal(await chip().locator('.workspace-clear').count(), 0)
  await button('工作区').click()
  assert.equal(await dialog().getByRole('button', { name: '移除关联' }).count(), 0)
  await button('关闭').click()
  await editor().fill('准备在另一个目录继续的草稿')
  await pick(null)
  await chip().locator('.folder-picker').click()
  assert.equal((await state()).selected, old)
  await pick(a)
  await chip().locator('.folder-picker').click()
  assert.equal((await state()).selected, old)
  await pick(b)
  await chip().locator('.folder-picker').click()
  await wait((s) => !s.selected && s.workspace === b)
  await win.getByRole('heading', { level: 1 }).waitFor()
  assert.equal(await editor().inputValue(), '准备在另一个目录继续的草稿')
  assert.ok(
    await project(a)
      .locator('[data-session-id="' + old + '"]')
      .isVisible()
  )
  const other = await send('B 工程讨论')
  assert.notEqual(old, other)
  await button('新对话').click()
  await wait((s) => !s.selected && !s.workspace)
  await project(a)
    .getByRole('button', { name: /项目内新建对话/ })
    .click()
  const old2 = await send('A 第二条')
  await projectAction(a, '修改项目名称')
  const field = dialog().getByRole('textbox', { name: '侧栏显示名称' })
  await field.fill('  ')
  assert.ok(await dialog().getByRole('button', { name: '保存名称' }).isDisabled())
  await field.fill('研发笔记')
  await field.press('Enter')
  await dialog().waitFor({ state: 'hidden' })
  assert.ok((await project(a).locator('.project-line').innerText()).includes('研发笔记'))
  assert.equal(await chip().locator('.folder-picker').innerText(), 'repo')
  assert.equal(await chip().locator('.folder-picker').getAttribute('title'), a)
  assert.equal((await state()).sessions.find((s) => s.id === old2).workspace, a)
  await app.close()
  await launch()
  assert.equal((await state()).projectAliases[a], '研发笔记')
  assert.equal(await chip().locator('.folder-picker').innerText(), 'repo')
  console.log('PASS · 无项目最近会话、草稿右侧 X、换项目自动新会话、别名不影响路径且重启保留')
  await projectAction(a, '删除项目')
  assert.match(await dialog().innerText(), /研发笔记.*2 个会话/)
  await button('取消').click()
  assert.ok((await state()).sessions.some((s) => s.id === old2))
  await projectAction(a, '删除项目')
  await win.keyboard.press('Escape')
  await dialog().waitFor({ state: 'hidden' })
  assert.equal((await state()).selected, old2)
  await projectAction(a, '删除项目')
  await dialog().getByRole('button', { name: '确认删除项目', exact: true }).click()
  await project(a).waitFor({ state: 'detached' })
  const remaining = await wait((s) => !s.selected && !s.workspace)
  assert.deepEqual(new Set(remaining.sessions.map((c) => c.id)), new Set([loose, other]))
  assert.ok(await project(b).isVisible())
  assert.equal(await readFile(join(a, 'untouched.txt'), 'utf8'), 'project source')
  // Keyboard access to project actions works in English as well.
  await button('设置').click()
  await win.getByLabel('界面语言').selectOption('en')
  await button('Close settings').click()
  const line = project(b).locator('.project-line')
  await line.getByRole('button', { name: 'More project actions' }).focus()
  await line.getByRole('button', { name: 'More project actions' }).press('ArrowDown')
  await menu().getByRole('menuitem', { name: 'Rename project' }).click()
  await dialog().getByRole('textbox', { name: 'Sidebar display name' }).fill('Team B')
  await dialog().getByRole('button', { name: 'Save name' }).click()
  await dialog().waitFor({ state: 'hidden' })
  await app.close()
  await launch()
  assert.deepEqual((await state()).projects, [b])
  assert.equal((await state()).projectAliases[b], 'Team B')
  assert.deepEqual(errors, [])
  console.log('PASS · 取消与确认、仅删除目标项目关联会话、源文件保留、英文项目操作')
} finally {
  await app?.close().catch(() => {})
}
