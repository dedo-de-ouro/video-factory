import { DatabaseSync, type StatementSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { dataFolder } from "./config.ts";

let opened: { file: string; db: DatabaseSync; ready: Map<string, StatementSync> } | undefined;
export function stock(): DatabaseSync {
  const file = path.join(dataFolder(), "factory.db");
  if (opened?.file === file) return opened.db;
  opened?.db.close();
  fs.mkdirSync(dataFolder(), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS videos (id TEXT PRIMARY KEY, request TEXT NOT NULL, created TEXT NOT NULL, pid INTEGER);
    CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, data TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS channels (id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES groups(id), data TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS styles (id TEXT PRIMARY KEY, data TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS steps (video TEXT REFERENCES videos(id), step TEXT, state TEXT NOT NULL, detail TEXT, changed TEXT NOT NULL, PRIMARY KEY (video, step));
    CREATE TABLE IF NOT EXISTS spending (video TEXT REFERENCES videos(id), step TEXT, provider TEXT, usd REAL, timestamp TEXT);
    CREATE TABLE IF NOT EXISTS runs (video TEXT REFERENCES videos(id), step TEXT, kind TEXT, units REAL, seconds REAL, whole INTEGER, timestamp TEXT);
    CREATE TABLE IF NOT EXISTS plan_usage (video TEXT, five REAL, five_reset INTEGER, week REAL, week_reset INTEGER, timestamp TEXT);
    CREATE TABLE IF NOT EXISTS corrections (id INTEGER PRIMARY KEY, video TEXT REFERENCES videos(id), step TEXT, scene TEXT, text TEXT, timestamp TEXT);
    CREATE TABLE IF NOT EXISTS scores (id INTEGER PRIMARY KEY, video TEXT REFERENCES videos(id), author TEXT, score REAL, criteria TEXT, comment TEXT, timestamp TEXT);
    CREATE TABLE IF NOT EXISTS results (video TEXT REFERENCES videos(id), platform TEXT, language TEXT, period TEXT, metrics TEXT, timestamp TEXT, PRIMARY KEY (video, platform, language, period));
    CREATE TABLE IF NOT EXISTS accounts (channel TEXT REFERENCES channels(id), platform TEXT, language TEXT, name TEXT NOT NULL, token TEXT NOT NULL, kids INTEGER, auto TEXT, PRIMARY KEY (channel, platform, language));
    CREATE TABLE IF NOT EXISTS posts (video TEXT REFERENCES videos(id), platform TEXT, language TEXT, state TEXT NOT NULL, visibility TEXT NOT NULL, ai INTEGER NOT NULL, session TEXT, external_id TEXT, url TEXT, detail TEXT, timestamp TEXT, PRIMARY KEY (video, platform, language));
    CREATE TABLE IF NOT EXISTS lessons (id INTEGER PRIMARY KEY, channel TEXT, skill TEXT, text TEXT, evidence TEXT, state TEXT, timestamp TEXT);
    CREATE TABLE IF NOT EXISTS ais (id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, limit_usd REAL NOT NULL DEFAULT 0, sees INTEGER, removed INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  // The lines of work came later: a database made before gets the columns now.
  const columns = (db.prepare("PRAGMA table_info(videos)").all() as { name: string }[]).map((c) => c.name);
  for (const [name, type] of [["queued", "INTEGER NOT NULL DEFAULT 0"], ["held", "INTEGER NOT NULL DEFAULT 0"], ["place", "REAL"], ["wait", "TEXT"], ["archived", "INTEGER NOT NULL DEFAULT 0"], ["slot", "TEXT"], ["series", "TEXT"]]) if (!columns.includes(name)) db.exec(`ALTER TABLE videos ADD COLUMN ${name} ${type}`);
  if (!(db.prepare("PRAGMA table_info(posts)").all() as { name: string }[]).some((c) => c.name === "at")) db.exec("ALTER TABLE posts ADD COLUMN at TEXT");
  if (!(db.prepare("PRAGMA table_info(ais)").all() as { name: string }[]).some((c) => c.name === "kind")) db.exec("ALTER TABLE ais ADD COLUMN kind TEXT");
  opened = { file, db, ready: new Map() };
  return db;
}
export const closeDatabase = () => { opened?.db.close(); opened = undefined; };
export const now = () => new Date().toISOString();
/** The lists ask the same questions for every video, so each question is prepared only once. */
function ask(sql: string): StatementSync {
  const db = stock(), known = opened!.ready.get(sql);
  if (known) return known;
  const s = db.prepare(sql); opened!.ready.set(sql, s); return s;
}
export const all = <T>(sql: string, ...v: (string | number | null)[]) => ask(sql).all(...v) as T[];
export const one = <T>(sql: string, ...v: (string | number | null)[]) => ask(sql).get(...v) as T | undefined;
export const run = (sql: string, ...v: (string | number | null)[]) => ask(sql).run(...v);
