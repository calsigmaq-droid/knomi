import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { Desktop } from '../dist/desktop.js'
import { Store } from '../dist/store.js'
import { message } from '../dist/agent.js'

async function fixture(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'knomi-project-lifecycle-')))
  const home = join(base, 'home'),
    a = join(base, 'first', 'repo'),
    b = join(base, 'second', 'repo')
  for (const folder of [home, a, b]) await mkdir(folder, { recursive: true })
  let picker = async () => a
  const d = new Desktop(home, { emit() {}, chooseFolder: () => picker() })
  t.after(async () => {
    await d.stop()
    d.store.close()
  })
  return {
    d,
    a,
    b,
    home,
    choose: (folder) => {
      picker = async () => folder
    },
    delayChoice: (fn) => {
      picker = fn
    }
  }
}
async function send(d, text) {
  await d.act({ type: 'send', text })
  for (let i = 0; i < 200 && d.state().busy; i++) await delay(7)
  const state = d.state()
  assert.equal(state.busy, false)
  return state.selected
}
test('legacy draft pointers migrate independently of a real imported session named draft', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'knomi-draft-migration-'))),
    database = join(home, 'history.sqlite')
  const old = new Store(database)
  old.addProfile({ id: 'bob', name: 'Bob' })
  old.import(
    {
      format: 'knomi.history',
      version: 1,
      agent: 'knomi',
      exported: 1,
      profiles: [
        {
          profile: { id: 'me', name: 'me' },
          sessions: [{ id: 'draft', title: 'imported', model: 'demo', created: 1, updated: 1, messages: [] }]
        }
      ]
    },
    'me',
    'merge'
  )
  old.setPref('workspace/me/draft', '/legacy/me')
  old.setPref('workspace/bob/draft', '/legacy/bob')
  old.setPref('migration/draftWorkspace/v1', '0')
  old.close()
  let d = new Desktop(home, { emit() {} })
  try {
    assert.equal(d.state().workspace, '/legacy/me')
    await d.act({ type: 'new' })
    assert.equal(d.state().workspace, '')
    await d.act({ type: 'open', id: 'draft' })
    assert.equal(d.state().workspace, '/legacy/me')
    await d.act({ type: 'profile', id: 'bob' })
    assert.equal(d.state().workspace, '/legacy/bob')
    assert.equal(d.store.pref('workspace/bob/draft', 'gone'), 'gone')
    await d.act({ type: 'detach' })
    d.store.close()
    d = new Desktop(home, { emit() {} })
    assert.equal(d.state().workspace, '')
    assert.ok(d.state().projects.includes('/legacy/bob'))
  } finally {
    d.store.close()
  }
})
test('global drafts are optional, project drafts detach, and an established binding cannot be reassigned', async (t) => {
  const { d, a, b, choose } = await fixture(t)
  await d.act({ type: 'workspace' })
  assert.equal(d.state().workspace, a)
  await d.act({ type: 'detach' })
  assert.equal(d.state().workspace, '')
  assert.ok(d.state().projects.includes(a))
  const unbound = await send(d, '随手记')
  assert.equal(d.state().sessions[0].workspace, '')
  await d.act({ type: 'workspace' })
  assert.equal(d.state().selected, unbound)
  assert.equal(d.state().workspace, a)
  await assert.rejects(d.act({ type: 'detach' }), /新会话/)
  await d.act({ type: 'workspace' })
  assert.equal(d.state().selected, unbound)
  choose(undefined)
  await d.act({ type: 'workspace' })
  assert.equal(d.state().selected, unbound)
  choose(b)
  await d.act({ type: 'workspace' })
  let s = d.state()
  assert.equal(s.selected, '')
  assert.equal(s.workspace, b)
  assert.deepEqual(s.messages, [])
  assert.equal(s.sessions.length, 1)
  assert.equal(s.sessions[0].workspace, a)
  const second = await send(d, 'second project')
  assert.notEqual(second, unbound)
  await d.act({ type: 'new' })
  assert.equal(d.state().workspace, '')
  await d.act({ type: 'projectChat', path: a })
  assert.equal(d.state().selected, '')
  assert.equal(d.state().workspace, a)
  await d.act({ type: 'detach' })
  await send(d, 'independent')
  s = d.state()
  assert.equal(s.workspace, '')
  assert.equal(s.sessions.filter((c) => !c.workspace).length, 1)
})
test('a delayed picker cannot rebind a different chat or profile', async (t) => {
  const { d, a, b, delayChoice } = await fixture(t)
  await d.act({ type: 'workspace' })
  const first = await send(d, 'original')
  let release
  delayChoice(
    () =>
      new Promise((resolve) => {
        release = resolve
      })
  )
  const pending = d.act({ type: 'workspace' })
  await d.act({ type: 'new' })
  release(b)
  await assert.rejects(pending, /重新选择/)
  assert.equal(d.state().workspace, '')
  assert.equal(d.store.pref('workspace/me/' + first), a)
})
test('project deletion is account/path scoped, checks confirmation membership and rolls back all rows on failure', async (t) => {
  const { d, a, b, home } = await fixture(t)
  await writeFile(join(a, 'code.txt'), 'source stays here')
  await d.act({ type: 'workspace' })
  const lib = d.library()
  lib.addFile('tips.md', Buffer.from('library stays here'))
  d.store.saveMemory('me', a, 'keep local memory')
  const make = (title, path) => {
    const s = d.store.createSession('me', title, 'demo')
    d.store.putMessage('me', s.id, message(s.id, s.created, 0, 'user', title))
    d.store.setPref('workspace/me/' + s.id, path)
    d.store.setPref('permission/me/' + s.id, 'assist')
    d.store.setPref('context/me/' + s.id, '{}')
    return s.id
  }
  const one = make('first', a),
    two = make('second', a),
    other = make('other', b),
    loose = make('loose', '')
  d.store.pin('me', one)
  d.store.addProfile({ id: 'bob', name: 'Bob' })
  d.store.import(d.store.archive('me', 'account'), 'bob', 'merge')
  d.store.setPref('workspace/bob/' + one, a)
  const target = { owner: 'me', path: a },
    ids = [one, two]
  await d.act({ type: 'open', id: other })
  await d.act({ type: 'renameProject', target, name: '  工具链  ' })
  await d.act({ type: 'foldProject', path: a })
  assert.equal(d.state().projectAliases[a], '工具链')
  assert.equal(d.state().workspace, b)
  assert.ok(d.state().projects.includes(a) && d.state().projects.includes(b))
  await assert.rejects(d.act({ type: 'renameProject', target, name: '  ' }), /名称/)
  await assert.rejects(d.act({ type: 'deleteProject', target, confirmed: false, sessionIds: ids }), /确认/)
  await assert.rejects(
    d.act({ type: 'deleteProject', target, confirmed: true, sessionIds: [one, one] }),
    /变化/
  )
  await assert.rejects(
    d.act({ type: 'deleteProject', target: { owner: 'bob', path: a }, confirmed: true, sessionIds: ids }),
    /未找到/
  )
  await assert.rejects(
    d.act({ type: 'deleteProject', target: { owner: 'me', path: '' }, confirmed: true, sessionIds: [loose] }),
    /未找到/
  )
  const task = {
    name: 'scheduled',
    prompt: 'check',
    frequency: 'once',
    next: Date.now() + 3600000,
    minutes: 5,
    model: 'demo',
    permission: 'ask'
  }
  d.schedules.edit('me', a, task)
  const saved = { ...d.schedules.all()[0], session: two, status: '已完成' }
  d.store.setPref('scheduledTasks', JSON.stringify([saved]))
  const drop = () => d.act({ type: 'deleteProject', target, confirmed: true, sessionIds: ids })
  const database = new DatabaseSync(join(home, 'history.sqlite'))
  try {
    database.exec(
      "CREATE TRIGGER fail_batch BEFORE DELETE ON sessions WHEN OLD.title='second' BEGIN SELECT RAISE(ABORT,'injected rollback'); END"
    )
    await assert.rejects(drop(), /injected rollback/)
    assert.ok(d.store.session('me', one) && d.store.session('me', two))
    assert.equal(d.schedules.all()[0].session, two)
    assert.equal(d.store.pref('workspace/me/' + one), a)
    assert.equal(d.state().projectAliases[a], '工具链')
    database.exec('DROP TRIGGER fail_batch')
  } finally {
    database.close()
  }
  await drop()
  const left = d.state()
  assert.equal(left.selected, other)
  assert.deepEqual(new Set(left.sessions.map((c) => c.id)), new Set([other, loose]))
  assert.ok(!left.projects.includes(a) && left.projects.includes(b))
  assert.equal(left.projectAliases[a], undefined)
  assert.ok(!left.foldedProjects.includes(a))
  assert.equal(d.schedules.all()[0].session, '')
  assert.equal(d.schedules.all()[0].enabled, true)
  for (const id of ids) {
    assert.deepEqual(d.store.messages('me', id), [])
    for (const k of ['workspace', 'permission', 'context'])
      assert.equal(d.store.pref(k + '/me/' + id, 'gone'), 'gone')
  }
  assert.ok(d.store.session('bob', one))
  assert.equal(d.store.pref('workspace/bob/' + one), a)
  assert.equal(d.store.memory('me', a), 'keep local memory')
  assert.equal(await readFile(join(a, 'code.txt'), 'utf8'), 'source stays here')
  assert.equal(lib.read('files/tips.md'), 'library stays here')
})
test('a live project cannot be removed; deletion of the selected or empty project returns an unbound draft', async (t) => {
  const { d, a, b, choose } = await fixture(t)
  await d.act({ type: 'workspace' })
  await d.act({ type: 'send', text: '示例写入' })
  for (let i = 0; i < 200 && !d.state().approval; i++) await delay(10)
  const id = d.state().selected,
    target = { owner: 'me', path: a }
  assert.ok(d.state().approval)
  await assert.rejects(
    d.act({ type: 'deleteProject', target, sessionIds: [id], confirmed: true }),
    /正在运行/
  )
  await d.stop()
  await d.act({ type: 'deleteProject', target, sessionIds: [id], confirmed: true })
  assert.equal(d.state().selected, '')
  assert.equal(d.state().workspace, '')
  choose(b)
  await d.act({ type: 'projectChat' })
  await d.act({ type: 'deleteProject', target: { owner: 'me', path: b }, confirmed: true, sessionIds: [] })
  assert.equal(d.state().workspace, '')
  assert.deepEqual(d.state().projects, [])
})
