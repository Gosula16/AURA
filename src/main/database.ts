import initSqlJs, { type Database as SqlDatabase, type SqlValue } from 'sql.js';
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { CreateMessageInput, CreateSessionInput, Message, Session, TranscriptSegment } from '../shared/contracts';

let db: SqlDatabase | undefined;
let databaseFile = '';
export async function initializeDatabase(): Promise<void> {
  databaseFile = path.join(app.getPath('userData'), 'aura.sqlite');
  const SQL = await initSqlJs({ locateFile: file => path.join(app.getAppPath(), 'node_modules', 'sql.js', 'dist', file) });
  db = new SQL.Database(fs.existsSync(databaseFile) ? new Uint8Array(fs.readFileSync(databaseFile)) : undefined);
  db.run('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, mode TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('user','assistant')),
      content TEXT NOT NULL, created_at TEXT NOT NULL,
      FOREIGN KEY(session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);
    CREATE TABLE IF NOT EXISTS transcripts (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL,
      FOREIGN KEY(session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS secure_secrets (key TEXT PRIMARY KEY, value BLOB NOT NULL);
  `);
  run('INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)', [1, new Date().toISOString()]);
  persist();
}
function requireDb(): SqlDatabase { if (!db) throw new Error('Database is not initialized'); return db; }
function run(sql: string, params: SqlValue[] = []): void { requireDb().run(sql, params); }
function all<T>(sql: string, params: SqlValue[] = []): T[] {
  const statement = requireDb().prepare(sql); statement.bind(params); const rows: T[] = [];
  try { while (statement.step()) rows.push(statement.getAsObject() as T); } finally { statement.free(); }
  return rows;
}
function persist(): void {
  const temp = `${databaseFile}.tmp`;
  fs.writeFileSync(temp, Buffer.from(requireDb().export()));
  fs.renameSync(temp, databaseFile);
}
export function listSessions(): Session[] { return all<Session>('SELECT id, title, mode, created_at AS createdAt, updated_at AS updatedAt FROM sessions ORDER BY updated_at DESC'); }
export function createSession(input: CreateSessionInput): Session {
  const now = new Date().toISOString();
  const row: Session = { id: randomUUID(), title: (input.title || 'New session').slice(0, 120), mode: input.mode, createdAt: now, updatedAt: now };
  run('INSERT INTO sessions(id,title,mode,created_at,updated_at) VALUES(?,?,?,?,?)', [row.id,row.title,row.mode,row.createdAt,row.updatedAt]); persist(); return row;
}
export function deleteSession(id: string): void { run('DELETE FROM sessions WHERE id = ?', [id]); persist(); }
export function listMessages(sessionId: string): Message[] { return all<Message>('SELECT id, session_id AS sessionId, role, content, created_at AS createdAt FROM messages WHERE session_id = ? ORDER BY created_at', [sessionId]); }
export function createMessage(input: CreateMessageInput): Message {
  const now = new Date().toISOString();
  const role = input.role ?? 'user';
  const row: Message = { id: randomUUID(), sessionId: input.sessionId, role, content: input.content.slice(0, 20000), createdAt: now };
  run('BEGIN');
  try { run('INSERT INTO messages(id,session_id,role,content,created_at) VALUES(?,?,?,?,?)', [row.id,row.sessionId,row.role,row.content,row.createdAt]); run('UPDATE sessions SET updated_at = ? WHERE id = ?', [now,input.sessionId]); run('COMMIT'); }
  catch (error) { run('ROLLBACK'); throw error; }
  persist(); return row;
}
export const saveMessage = createMessage;
export function saveSetting(key: string, value: unknown): void { run('INSERT INTO settings(key,value_json) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json', [key,JSON.stringify(value)]); persist(); }
export function loadSetting<T>(key: string, fallback: T): T { const row = all<{ value_json: string }>('SELECT value_json FROM settings WHERE key=?', [key])[0]; return row ? JSON.parse(row.value_json) as T : fallback; }
export function saveSecret(key: string, value: Buffer): void { run('INSERT INTO secure_secrets(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [key,value]); persist(); }
export function loadSecret(key: string): Buffer | undefined { const value = all<{ value: Uint8Array }>('SELECT value FROM secure_secrets WHERE key=?', [key])[0]?.value; return value ? Buffer.from(value) : undefined; }
export function deleteSecret(key: string): void { run('DELETE FROM secure_secrets WHERE key=?', [key]); persist(); }
export function addTranscript(sessionId: string, text: string): TranscriptSegment {
  const row: TranscriptSegment = { id: randomUUID(), sessionId, text: text.slice(0, 20000), createdAt: new Date().toISOString() };
  run('INSERT INTO transcripts(id,session_id,text,created_at) VALUES(?,?,?,?)', [row.id,row.sessionId,row.text,row.createdAt]);
  run('UPDATE sessions SET updated_at=? WHERE id=?', [row.createdAt,row.sessionId]); persist(); return row;
}
export function listTranscripts(sessionId: string): TranscriptSegment[] { return all<TranscriptSegment>('SELECT id,session_id AS sessionId,text,created_at AS createdAt FROM transcripts WHERE session_id=? ORDER BY created_at', [sessionId]); }
export function closeDatabase(): void { db?.close(); db = undefined; }
