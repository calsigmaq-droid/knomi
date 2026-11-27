import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright-core'
import { decodeArchive } from '../dist/archive.js'

// File chooser responses are deterministic. Every application action below goes through its actual window.
const temp = await mkdtemp(join(tmpdir(),'knomi-desktop-'))
const project = join(temp,'project'), home = join(temp,'home'), exported = join(temp,'history.md')
await mkdir(project); await mkdir(home)
await writeFile(join(project,'README.md'),'sample-project-from-disk')
const requests = []
const server = createServer(async (req,res) => {
  try {
    assert.equal(req.url,'/v1/chat/completions')
    assert.equal(req.headers.authorization,'Bearer test-fixture-only')
    let raw = ''
    for await (const part of req) raw += part
    const body = JSON.parse(raw)
    requests.push(body)
    assert.equal(body.model,'fixture-chat')
    res.writeHead(200,{'Content-Type':'text/event-stream'})
    const event=(delta,finish_reason=null) => res.write('data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\n\n')
    if (body.messages.at(-1).role !== 'tool') {
      assert.ok(body.tools.some(t => t.function.name === 'read_file'))
      event({tool_calls:[{index:0,id:'call-read',type:'function',function:{name:'read_file',arguments:'{"path":'}}]})
      event({tool_calls:[{index:0,function:{arguments:'"README.md"}'}}]},'tool_calls')
    } else {
      assert.equal(body.messages.at(-1).content,'sample-project-from-disk')
      assert.equal(body.messages.at(-1).tool_call_id,'call-read')
      event({content:'模型已读到 '}); event({content:'sample-project-from-disk。'},'stop')
    }
    res.end('data: [DONE]\n\n')
  } catch (error) { res.destroy(error); console.error(error); process.exitCode=1 }
})
await new Promise((resolve,reject) => {server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
const env = {...process.env, KNOMI_HOME:home}
delete env.ELECTRON_RUN_AS_NODE
const launch = () => electron.launch({ args:['.'],env,timeout:25000 })
let app
try {
  app = await launch()
  let win = await app.firstWindow()
  win.setDefaultTimeout(9000)
  const errors=[]
  win.on('pageerror',e => errors.push(e.message))
  const button = name => win.getByRole('button',{name,exact:true})
  const state = () => win.evaluate(() => window.knomi.state())
  const wait = async predicate => {
    const deadline = Date.now() + 12000
    while (Date.now() < deadline) {
      if (await win.evaluate(predicate)) return
      await delay(40)
    }
    throw new Error('Desktop state did not settle')
  }
  const send = async text => {
    await win.locator('dialog[open]').waitFor({state:'hidden'})
    const editor = win.getByRole('textbox',{name:'给 knomi 发消息'})
    await editor.click()
    await editor.fill(text)
    await button('发送').click()
  }
  const idle = () => wait(async () => { const s=await window.knomi.state(); return !!s.selected && !s.busy })
  await win.getByRole('heading',{level:1}).waitFor()
  assert.equal(await win.title(),'knomi'); assert.equal((await state()).profile.id,'me')
  if (process.env.KNOMI_EVIDENCE_DIR) {
    await mkdir(process.env.KNOMI_EVIDENCE_DIR,{recursive:true})
    await win.screenshot({path:join(process.env.KNOMI_EVIDENCE_DIR,'home.png')})
  }
  console.log('PASS · 新窗口、knomi 标识和免登录账号')
  await app.evaluate(({dialog},{project,exported}) => {
    dialog.showOpenDialog = async (...args) => {
      const options=args.at(-1)
      return {canceled:false,filePaths:[options.properties.includes('openDirectory') ? project : exported]}
    }
    dialog.showSaveDialog = async () => ({canceled:false,filePath:exported})
  },{project,exported})
  await button('选择工作区').click()
  await button('记忆').click()
  await win.locator('dialog textarea').fill('优先使用 TypeScript')
  await button('保存记忆').click()
  await send('列出项目结构'); await idle()
  assert.ok((await state()).messages.some(m=>m.role==='assistant' && m.text.includes('README.md')))
  const transcript = await win.locator('.transcript').boundingBox()
  const user = win.locator('article[data-role="user"]').first()
  for (const selector of ['.speaker','.prose','.message-actions']) {
    const box = await user.locator(selector).boundingBox()
    assert.ok(Math.abs(box.x + box.width - transcript.x - transcript.width) < 1, selector + ' should align right')
  }
  const assistantIcon = await win.locator('article[data-role="assistant"] .speaker svg').first().boundingBox()
  assert.ok(Math.abs(assistantIcon.x - transcript.x) < 1, 'Assistant should align left')
  await send('示例写入')
  await button('拒绝修改').click(); await idle()
  await assert.rejects(readFile(join(project,'knomi-example.txt')))
  await send('示例写入'); await button('允许写入').click(); await idle()
  assert.equal(await readFile(join(project,'knomi-example.txt'),'utf8'),'Hello from knomi!\n')
  console.log('PASS · 工作区、项目记忆、真实目录读取、拒绝和批准写文件')
  await button('打开模型设置').click()
  await win.getByRole('combobox',{name:'模型配置',exact:true}).selectOption('+')
  await win.getByLabel('配置名称').fill('fixture')
  await win.getByLabel('模型 ID').fill('fixture-chat')
  await win.getByLabel('API 地址').fill('http://127.0.0.1:'+server.address().port+'/v1')
  await win.getByLabel('API Key').fill('test-fixture-only')
  await button('保存并使用').click()
  await send('检查 README'); await idle()
  let current=await state()
  assert.equal(current.messages.at(-1).text,'模型已读到 sample-project-from-disk。')
  assert.equal(requests.length,2); assert.match(requests[0].messages[0].content,/优先使用 TypeScript/)
  assert.ok(!JSON.stringify(current).includes('test-fixture-only'))
  await button('选择模型').click(); await button('本地演示').click()
  console.log('PASS · 设置保存、Bearer 请求、SSE 工具往返、会话内切换模型')
  const originalCount=current.messages.length
  await win.locator('article').last().getByRole('button',{name:'导出此消息'}).click()
  await win.getByRole('status').filter({hasText:'已导出至'}).waitFor()
  assert.equal(decodeArchive(await readFile(exported,'utf8')).profiles[0].sessions[0].messages.length,1)
  await button('聊天记录').click(); await button('导出文件').click()
  await win.locator('dialog').getByRole('status').filter({hasText:'已导出至'}).waitFor()
  assert.equal(decodeArchive(await readFile(exported,'utf8')).profiles[0].sessions[0].messages.length,originalCount)
  assert.ok(!(await readFile(exported,'utf8')).includes('test-fixture-only'))
  await button('关闭').click()
  await button('切换账号').click(); await win.getByLabel('新档案名称').fill('学习档案'); await button('新建档案').click()
  await button('合并到此账号').click()
  await win.locator('dialog').getByRole('status').filter({hasText:'新增 1 个会话'}).waitFor()
  await button('关闭').click(); await button('聊天记录').click()
  await button('选择历史文件').click()
  await win.locator('dialog').getByRole('status').filter({hasText:'新增 0 个会话、0 条消息'}).waitFor()
  await button('关闭').click()
  await button('搜索会话').click(); await win.getByLabel('搜索标题或正文').fill('sample-project-from-disk')
  await win.locator('dialog .results button').first().click()
  current=await state()
  assert.equal(current.profile.name,'学习档案'); assert.equal(current.messages.length,originalCount)
  assert.equal(current.workspace,''); assert.equal(current.memory,'')
  const chatRow=win.locator('.session-row').first()
  await chatRow.hover(); await chatRow.getByRole('button',{name:'置顶会话',exact:true}).click()
  await wait(async () => (await window.knomi.state()).sessions[0].pinned===1)
  await button('切换账号').click(); await win.locator('dialog .choice-list button').filter({hasText:'me'}).click(); await button('关闭').click()
  assert.equal((await state()).messages.length,originalCount)
  console.log('PASS · 单条与整库 Markdown、账号合并去重、原账号保留、正文搜索和置顶')
  await send('你好'); await idle()
  assert.equal((await state()).messages.at(-1).state,'done')
  assert.deepEqual(errors,[])
  await app.close()
  app = await launch(); win = await app.firstWindow()
  await win.getByRole('textbox',{name:'给 knomi 发消息'}).waitFor()
  const reopened=await state()
  assert.equal(reopened.profile.id,'me'); assert.equal(reopened.selected,current.selected)
  assert.equal(reopened.messages.length,originalCount+2); assert.equal(reopened.model,'demo')
  assert.equal(reopened.memory,'优先使用 TypeScript')
  assert.ok(reopened.models.find(m=>m.id==='fixture').hasKey)
  console.log('PASS · 重启恢复账号、选中会话、记忆、密钥配置和消息')
} catch (error) {
  if (app) console.error('Window at failure:',await app.windows()[0]?.locator('body').innerText().catch(()=>'(closed)'))
  throw error
} finally {
  await app?.close().catch(()=>{})
  await new Promise(resolve=>server.close(resolve))
}
