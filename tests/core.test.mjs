import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Store } from '../dist/store.js'
import { decodeArchive, encodeArchive } from '../dist/archive.js'
import { message } from '../dist/agent.js'
import { prepareContext } from '../dist/context.js'
import { ConfigFile, validateModel } from '../dist/config.js'
import { profileForIdentity } from '../dist/auth.js'
import { readCompletion } from '../dist/provider.js'
import { Workspace } from '../dist/workspace.js'
import { Desktop } from '../dist/desktop.js'

function fixture(t) {
  const db = new Store(':memory:')
  t.after(() => db.close())
  const s = db.createSession('me','学习记录','demo')
  const prompt = message('turn',1,0,'user','测试 emoji 🧩、多行\n<!-- knomi.history/v1 -->')
  const reply = message('turn',1,1000,'assistant','正文和代码围栏\n' + String.fromCharCode(96).repeat(3))
  db.putMessage('me',s.id,prompt); db.putMessage('me',s.id,reply)
  db.addProfile({ id: 'bob',name: 'Bob' })
  return { db,s,prompt,reply }
}
test('Markdown and JSON restore every message and preserve source and stable ordering', t => {
  const { db,s,reply } = fixture(t)
  const whole = db.archive('me','device')
  for (const kind of ['md','json']) assert.deepEqual(decodeArchive(encodeArchive(whole,kind).replaceAll('\n','\r\n')),whole)
  const single = db.archive('me','message',s.id,reply.id)
  assert.equal(single.profiles[0].sessions[0].messages.length,1)
  assert.equal(db.import(single,'bob','merge').messages,1)
  assert.deepEqual(db.import(db.archive('me','account'),'bob','merge'),{ sessions: 0, messages: 1, skipped: 1 })
  assert.deepEqual(db.messages('bob',s.id),db.messages('me',s.id))
  assert.equal(db.import(whole,'bob','merge').messages,0)
  assert.equal(db.import(single,'bob','copy').sessions,1)
  assert.equal(db.sessions('me').length,1)
})
test('device restore recreates owner namespaces and merge rolls back a preceding insert on conflict', t => {
  const { db,s } = fixture(t)
  db.import(db.archive('me','account'),'bob','merge')
  const target = new Store(':memory:'); t.after(() => target.close())
  const data = db.archive('me','device')
  assert.equal(target.import(data,'me','restore').messages,4)
  assert.deepEqual(target.profiles(),db.profiles())
  const broken = db.archive('me','account')
  const list = broken.profiles[0].sessions[0].messages
  list.unshift({ ...list[0], id: 'new-id' })
  list[1].text = '冲突'
  assert.throws(() => db.import(broken,'bob','merge'),/独立副本/)
  assert.equal(db.messages('bob',s.id).length,2)
})
test('malformed archives fail before any data is written', t => {
  const { db } = fixture(t)
  const data = db.archive('me','account')
  data.profiles[0].sessions[0].messages[0].role = 'system'
  assert.throws(() => decodeArchive(JSON.stringify(data)),/消息角色/)
  assert.throws(() => decodeArchive('# notes'),/历史文件/)
})
test('remote account mapping is stable across display names and separates issuers', () => {
  const identity = { issuer:'test',subject:'123',displayName:'A' }
  assert.equal(profileForIdentity(identity).id,profileForIdentity({ ...identity,displayName:'B' }).id)
  assert.notEqual(profileForIdentity(identity).id,profileForIdentity({ ...identity,issuer:'other' }).id)
})
test('future login adapter can merge me independently into two remote accounts', async t => {
  const dir = await mkdtemp(join(tmpdir(),'knomi-login-'))
  const desktop = new Desktop(dir,{emit() {}})
  t.after(() => desktop.store.close())
  const s = desktop.store.createSession('me','原始笔记','demo')
  desktop.store.putMessage('me',s.id,message('turn',1,0,'user','保持原文'))
  for (const subject of ['one','two']) {
    desktop.acceptLogin({issuer:'example',subject,displayName:'同一显示名'})
    const target=desktop.state().profile.id
    await desktop.act({type:'mergeMe',target})
    await desktop.act({type:'mergeMe',target})
    assert.deepEqual(desktop.store.messages(target,s.id),desktop.store.messages('me',s.id))
  }
  await desktop.act({type:'profile',id:'me'})
  assert.equal(desktop.state().profiles.length,3)
  assert.equal(desktop.store.messages('me',s.id).length,1)
})
test('session context includes complete recent turns and skips partial, tool-only and failed replies', t => {
  const { db,s } = fixture(t)
  const hist = db.messages('me',s.id)
  const history=()=>prepareContext('knomi',hist,[],8192,false).messages.slice(1)
  assert.deepEqual(history().map(m => m.role),['user','assistant'])
  hist[1].state='interrupted'
  assert.deepEqual(history(),[])
})
test('workspace preview and refusal, stale edits, bounded files and path confinement', async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(),'knomi-tools-')))
  const root = join(base,'project'), secret = join(root,'internal')
  await mkdir(root); await mkdir(secret)
  const ws = new Workspace(root,secret), signal = new AbortController().signal
  const create = (allow) => ws.run('write_file',{ path: 'one.ts',content:'one' },allow,signal)
  assert.match(await create(async change => { assert.equal(change.before,null); return false }),/拒绝/)
  assert.equal(await ws.list(),'')
  await create(async () => true)
  assert.equal(await ws.read('one.ts'),'one')
  await assert.rejects(ws.run('write_file',{path:'one.ts',content:'two'},async () => {
    await writeFile(join(root,'one.ts'),'changed externally'); return true
  },signal),/已改变/)
  assert.equal(await ws.read('one.ts'),'changed externally')
  await assert.rejects(ws.read('../secret'))
  await assert.rejects(ws.read('internal/key'))
  if (process.platform !== 'win32') { await symlink(base,join(root,'alias')); await assert.rejects(ws.read('alias/anything'),/链接/) }
  await writeFile(join(root,'large'),Buffer.alloc(65537))
  await assert.rejects(ws.read('large'),/64 KiB/)
})
function stream(bytes,size=1) {
  return new ReadableStream({start(controller) {
    for (let i=0;i<bytes.length;i+=size) controller.enqueue(bytes.subarray(i,i+size))
    controller.close()
  }})
}
test('SSE handles split UTF-8, CRLF, heartbeats, usage frames and interleaved tool argument pieces', async () => {
  const frame = (delta,finish_reason=null) => 'data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\r\n\r\n'
  const source = ': heartbeat\r\n\r\n' + frame({ content:'你好🧩', reasoning_content:'test' }) +
    frame({tool_calls:[{index:0,id:'call-1',function:{name:'read_file',arguments:'{"path"'}}]}) +
    frame({tool_calls:[{index:0,function:{arguments:':"a"}'}}]},'tool_calls') +
    'data: {"choices":[]}\r\n\r\ndata: [DONE]\r\n\r\n'
  const seen = []
  const r = await readCompletion(stream(Buffer.from(source)),piece => seen.push(piece))
  assert.equal(seen.join(''),'你好🧩')
  assert.equal(r.reasoning,'test')
  assert.equal(r.calls[0].function.arguments,'{"path":"a"}')
  await assert.rejects(readCompletion(stream(Buffer.from(frame({content:'half'}))),() => {}),/断开/)
  await assert.rejects(readCompletion(stream(Buffer.from(frame({content:'half'},'length'))),() => {}),/长度/)
})
test('config round trips, retains masked key only for same URL and rejects insecure remote origins', async () => {
  const dir=await mkdtemp(join(tmpdir(),'knomi-config-'))
  const file=new ConfigFile(join(dir,'models.json'))
  const m={id:'test',model:'x',baseURL:'https://example.org/v1',apiKey:'fixture-key'}
  file.saveModel(m); file.saveModel({...m,apiKey:''})
  assert.equal(file.read().models.at(-1).apiKey,'fixture-key')
  file.saveModel({...m,baseURL:'https://example.com/v1',apiKey:''})
  assert.equal(file.read().models.at(-1).apiKey,'')
  assert.equal(JSON.parse(await readFile(file.path,'utf8')).defaultModel,'test')
  assert.throws(() => validateModel({...m,baseURL:'http://example.org'}))
})
