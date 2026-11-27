import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { Archive, Message, Profile, Session, Transcript } from './types.js'
import { AGENT_ID } from './types.js'

export type HistoryScope = 'device' | 'account' | 'session' | 'message'
export type ImportMode = 'merge' | 'copy' | 'restore'
export interface ImportCount { sessions: number; messages: number; skipped: number }

export class Store {
  private readonly db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(
        owner TEXT REFERENCES profiles(id), id TEXT, title TEXT NOT NULL, model TEXT NOT NULL,
        created INTEGER NOT NULL, updated INTEGER NOT NULL, pinned INTEGER DEFAULT 0,
        PRIMARY KEY(owner,id));
      CREATE TABLE IF NOT EXISTS messages(
        owner TEXT, session TEXT, id TEXT, turn TEXT NOT NULL, started INTEGER NOT NULL,
        position INTEGER NOT NULL, at INTEGER NOT NULL, role TEXT NOT NULL, state TEXT NOT NULL, text TEXT NOT NULL,
        PRIMARY KEY(owner,session,id), FOREIGN KEY(owner,session) REFERENCES sessions(owner,id));
      CREATE INDEX IF NOT EXISTS message_order ON messages(owner,session,started,turn,position);
      CREATE TABLE IF NOT EXISTS preferences(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS memories(owner TEXT, workspace TEXT, text TEXT NOT NULL, PRIMARY KEY(owner,workspace));
      INSERT OR IGNORE INTO profiles VALUES ('me','me');
    `)
    if(!this.db.prepare('PRAGMA table_info(messages)').all().some(c=>c.name==='extras')) this.db.exec("ALTER TABLE messages ADD COLUMN extras TEXT NOT NULL DEFAULT '{}'")
  }

  close() { this.db.close() }

  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  profiles(): Profile[] {
    return this.db.prepare("SELECT id,name FROM profiles ORDER BY id != 'me',name,id").all() as unknown as Profile[]
  }

  addProfile(profile: Profile) {
    this.db.prepare('INSERT OR IGNORE INTO profiles(id,name) VALUES(?,?)').run(profile.id,profile.name)
  }

  pref(key: string, fallback = ''): string {
    return this.db.prepare('SELECT value FROM preferences WHERE key=?').get(key)?.value as string ?? fallback
  }

  setPref(key: string, value: string) {
    this.db.prepare('INSERT INTO preferences VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value)
  }

  sessions(owner: string): (Session & { pinned: number })[] {
    return this.db.prepare('SELECT id,title,model,created,updated,pinned FROM sessions WHERE owner=? ORDER BY updated DESC,id')
      .all(owner) as unknown as (Session & { pinned: number })[]
  }

  navigationSessions(owner: string): (Session & { pinned:number; workspace:string })[] {
    return this.db.prepare(`SELECT s.id,s.title,s.model,s.created,s.updated,s.pinned,coalesce(p.value,'') AS workspace
      FROM sessions s LEFT JOIN preferences p ON p.key='workspace/' || s.owner || '/' || s.id
      WHERE s.owner=? ORDER BY s.updated DESC,s.id`).all(owner) as unknown as (Session & { pinned:number; workspace:string })[]
  }

  session(owner: string, id: string): Session | undefined {
    return this.db.prepare('SELECT id,title,model,created,updated FROM sessions WHERE owner=? AND id=?')
      .get(owner,id) as unknown as Session | undefined
  }

  search(owner: string, term: string) {
    return this.db.prepare(`SELECT s.id FROM sessions s WHERE s.owner=? AND
      (instr(lower(s.title),lower(?)) OR EXISTS (SELECT 1 FROM messages m WHERE
      m.owner=s.owner AND m.session=s.id AND instr(lower(m.text),lower(?)))) ORDER BY s.updated DESC`)
      .all(owner,term,term).map(r => String(r.id))
  }

  private insertSession(owner: string, s: Session) {
    this.db.prepare('INSERT INTO sessions(owner,id,title,model,created,updated) VALUES(?,?,?,?,?,?)')
      .run(owner,s.id,s.title,s.model,s.created,s.updated)
  }

  createSession(owner: string, title: string, model: string): Session {
    const now = Date.now()
    const session = { id: randomUUID(), title, model, created: now, updated: now }
    this.insertSession(owner,session)
    return session
  }

  pin(owner: string, id: string) {
    this.db.prepare('UPDATE sessions SET pinned=1-pinned WHERE owner=? AND id=?').run(owner,id)
  }

  selectModel(owner: string, id: string, model: string) {
    this.db.prepare('UPDATE sessions SET model=? WHERE owner=? AND id=?').run(model,owner,id)
  }

  messages(owner: string, id: string): Message[] {
    return this.db.prepare('SELECT id,turn,started,position,at,role,state,text,extras FROM messages WHERE owner=? AND session=? ORDER BY started,turn,position,at,id')
      .all(owner,id).map(({extras,...row})=>({...row,...JSON.parse(String(extras))})) as Message[]
  }

  putMessage(owner: string, session: string, m: Message) {
    this.db.prepare(`INSERT INTO messages(owner,session,id,turn,started,position,at,role,state,text,extras) VALUES(?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(owner,session,id) DO UPDATE SET state=excluded.state,text=excluded.text`)
      .run(owner,session,m.id,m.turn,m.started,m.position,m.at,m.role,m.state,m.text,JSON.stringify({attachments:m.attachments,skill:m.skill,activity:m.activity}))
    this.db.prepare('UPDATE sessions SET updated=MAX(updated,?) WHERE owner=? AND id=?').run(m.at,owner,session)
  }

  memory(owner: string, workspace: string) {
    return this.db.prepare('SELECT text FROM memories WHERE owner=? AND workspace=?').get(owner,workspace)?.text as string ?? ''
  }

  saveMemory(owner: string, workspace: string, text: string) {
    this.db.prepare('INSERT INTO memories VALUES(?,?,?) ON CONFLICT(owner,workspace) DO UPDATE SET text=excluded.text')
      .run(owner,workspace,text)
  }

  archive(owner: string, scope: HistoryScope, sessionId?: string, messageId?: string): Archive {
    const profiles = this.profiles().filter(p => scope === 'device' || p.id === owner)
    const groups = profiles.map(profile => {
      const sessions: Transcript[] = []
      for (const s of this.sessions(profile.id)) {
        if ((scope === 'session' || scope === 'message') && s.id !== sessionId) continue
        const { pinned: _pinned, ...metadata } = s
        const messages = this.messages(profile.id,s.id).filter(m => scope !== 'message' || m.id === messageId)
        if (scope === 'message' && !messages.length) throw new Error('找不到所选消息')
        sessions.push({ ...metadata, messages: messages.map(m => ({ ...m })) })
      }
      if ((scope === 'session' || scope === 'message') && !sessions.length) throw new Error('请先选择会话')
      return { profile: { ...profile }, sessions }
    })
    return { format: 'knomi.history', version: 1, agent: AGENT_ID, exported: Date.now(), profiles: groups }
  }

  import(data: Archive, target: string, mode: ImportMode): ImportCount {
    return this.transaction(() => {
      const count = { sessions: 0, messages: 0, skipped: 0 }
      for (const group of data.profiles) {
        const owner = mode === 'restore' ? group.profile.id : target
        if (mode === 'restore') this.addProfile(group.profile)
        for (const incoming of group.sessions) {
          const id = mode === 'copy' ? randomUUID() : incoming.id
          if (!this.session(owner,id)) {
            this.insertSession(owner,{ ...incoming, id })
            count.sessions++
          }
          const existing = new Map(this.messages(owner,id).map(m => [m.id,m]))
          for (const m of incoming.messages) {
            const previous = existing.get(m.id)
            if (previous) {
              if (JSON.stringify(previous.attachments??[])!==JSON.stringify(m.attachments??[]) || previous.skill!==m.skill || previous.activity!==m.activity || previous.text !== m.text || previous.role !== m.role || previous.state !== m.state ||
                  previous.turn !== m.turn || previous.position !== m.position || previous.started !== m.started || previous.at !== m.at) {
                throw new Error('相同消息 ID 的内容有差异。请用「导入为独立副本」保留两个版本。')
              }
              count.skipped++
            } else {
              this.putMessage(owner,id,m)
              existing.set(m.id,m)
              count.messages++
            }
          }
        }
      }
      return count
    })
  }
}
