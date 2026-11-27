import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron as electron } from 'playwright-core'
import { Store } from '../dist/store.js'

const data = await realpath(await mkdtemp(join(tmpdir(), 'knomi-ui-settings-')))
const rootA = join(data, 'a', 'workspace'),
  rootB = join(data, 'b', 'workspace')
await mkdir(rootA, { recursive: true })
await mkdir(rootB, { recursive: true })
const profile = join(data, 'app')
await mkdir(profile)
const old = new Store(join(profile, 'history.sqlite'))
for (const [path, titles] of [
  [rootA, ['分析接口', '梳理入口', '修改配置', '整理记忆', '组件依赖', '检查导入', '迁移数据']],
  [rootB, ['另一个同名工程']]
]) {
  for (const title of titles) {
    const s = old.createSession('me', title, 'demo')
    old.setPref('workspace/me/' + s.id, path)
  }
}
old.createSession('me', '无工程的聊天', 'demo')
old.close()
const env = { ...process.env, KNOMI_HOME: profile }
delete env.ELECTRON_RUN_AS_NODE
let app, win
const errors = []
const start = async () => {
  const executablePath = process.env.KNOMI_TEST_EXECUTABLE
  app = await electron.launch({
    args: executablePath ? [] : ['.'],
    ...(executablePath ? { executablePath } : {}),
    env,
    timeout: 30000
  })
  win = await app.firstWindow()
  win.setDefaultTimeout(8000)
  win.on('pageerror', (e) => errors.push(e.message))
  await win.locator('.project-list').waitFor()
}
const button = (name) => win.getByRole('button', { name, exact: true })
const shot = async (name) => {
  if (process.env.KNOMI_EVIDENCE_DIR) {
    await mkdir(process.env.KNOMI_EVIDENCE_DIR, { recursive: true })
    await win.screenshot({ path: join(process.env.KNOMI_EVIDENCE_DIR, name), scale: 'css' })
  }
}
const wait = async (fn) => {
  for (let i = 0; i < 180; i++) {
    if (await win.evaluate(fn)) return
    await delay(40)
  }
  throw Error('Window did not settle')
}
try {
  await start()
  const group = win.locator('.project-group').filter({ has: win.getByTitle(rootA, { exact: true }) })
  assert.equal(await win.locator('.project-group').count(), 2)
  assert.equal(await group.locator('.project-chats .session-link').count(), 5)
  await group.getByRole('button', { name: '展开显示' }).click()
  assert.equal(await group.locator('.project-chats .session-link').count(), 7)
  await group.getByTitle(rootA, { exact: true }).click()
  await wait(async () => (await window.knomi.state()).foldedProjects.length === 1)
  assert.ok(await win.locator('.history .session-row').filter({ hasText: '无工程的聊天' }).isVisible())
  await button('设置').click()
  assert.equal(await win.locator('#step-limit').inputValue(), '2000')
  assert.equal(await win.getByLabel('单次普通调用输出上限（tokens）').inputValue(),'20000')
  await win.locator('#output-limit').fill('12000');await button('保存输出上限').click()
  await win.locator('#step-limit').fill('27')
  await button('保存上限').click()
  await win.getByLabel('界面语言').selectOption('en')
  await win.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
  assert.equal(await win.locator('html').getAttribute('lang'), 'en')
  await win.getByLabel('Send shortcut').selectOption('modifier')
  await win.getByRole('tab', { name: 'Appearance' }).click()
  await button('Dark').click()
  await wait(() => document.documentElement.dataset.theme === 'dark')
  await win.getByRole('tab', { name: 'General' }).click()
  await win.locator('#step-limit').fill('2000')
  await button('Save limit').click()
  await group.getByTitle(rootA, { exact: true }).click()
  await wait(async () => (await window.knomi.state()).settings.maxModelSteps === 2000)
  await shot('v03-settings.png')
  await group.getByTitle(rootA, { exact: true }).click()
  await win.locator('#step-limit').fill('27')
  await button('Save limit').click()
  await win.getByRole('tab', { name: 'Appearance' }).click()
  await win.getByLabel('Interface scale').selectOption('110')
  await win.getByRole('tab', { name: 'Model configuration', exact: true }).click()
  await win.getByRole('combobox', { name: 'Model configuration', exact: true }).waitFor()
  await win.getByLabel('API base URL').waitFor()
  await button('Close settings').click()
  await button('Memory').click()
  await win.getByRole('dialog', { name: 'Memory' }).waitFor()
  await button('Close').click()
  await button('Scheduled tasks').click()
  await button('New task').click()
  await win.getByLabel('Task name').waitFor()
  await button('Close').click()
  await button('New chat').click()
  const prompt = win.getByRole('textbox', { name: 'Message knomi' })
  await prompt.fill('Hello')
  await prompt.press('Enter')
  assert.equal((await win.evaluate(() => window.knomi.state())).selected, '')
  assert.equal(await prompt.inputValue(), 'Hello\n')
  await prompt.press('Control+Enter')
  await wait(async () => {
    const s = await window.knomi.state()
    return !!s.selected && !s.busy
  })
  assert.match(await win.locator('.assistant .prose').innerText(), /local demo mode/)
  await app.close()
  await start()
  assert.equal(await win.locator('html').getAttribute('lang'), 'en')
  assert.equal(await win.locator('html').getAttribute('data-theme'), 'dark')
  const persisted = await win.evaluate(() => window.knomi.state())
  assert.equal(persisted.settings.maxModelSteps, 27)
  assert.equal(persisted.settings.maxOutputTokens,12000)
  assert.equal(persisted.settings.zoom, 110)
  assert.deepEqual(persisted.foldedProjects, [rootA])
  assert.equal(await win.getByTitle(rootA, { exact: true }).getAttribute('aria-expanded'), 'false')
  assert.ok(await win.locator('.session-row').filter({ hasText: '无工程的聊天' }).isVisible())
  await button('Settings').click()
  await win.getByLabel('Interface language').selectOption('zh-CN')
  await win.getByRole('heading', { name: '设置', exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'PASS · default 2,000 steps and 20,000 output tokens, persisted settings, English/Chinese UI, dark theme, send shortcut and legacy project grouping'
  )
} finally {
  await app?.close().catch(() => {})
}
