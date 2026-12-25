// Groups and channels. The data belongs to the user and stays in the local database; the templates/ folder is only the starting point.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { platforms } from "../platforms/index.ts";
import { stock, run, all, one } from "./database.ts";
import { ROOT, dataFolder, languages, readJson } from "./config.ts";
import { UsageError, type Channel, type ReadyChannel, type Group, type Gate, type Style } from "./types.ts";

type Input = Record<string, unknown>;
interface Row { id: string; data: string; archived: number; group_id: string }
const GATES: Gate[] = ["script", "preview", "publishing"];

function atomically<T>(fn: () => T): T {
  const db = stock();
  db.exec("BEGIN IMMEDIATE");
  try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
}
/** The guides of the included styles as they were published before. One that is still the same was never edited, so it can be updated. */
const PUBLISHED = "25612bb1 d744871d 7e316af5 96ca5b52 bd443638 e40e2b60 872cde0e 57b4afa3 4fb5abed c6e6de63 8652ca0a 7184949f 5e241379 5e0ace48 dd7f3878 7c5359d4 e6b2939a e2712e30 f493fbc2 4fd431e5 8e3b2e1f 6d29c102";
const untouched = (guide: string) => PUBLISHED.includes(crypto.createHash("sha256").update(guide).digest("hex").slice(0, 8));

/** Copies the templates the first time. After that, whatever the person changes or archives doesn't come back by itself. */
export function prepare() {
  const version = () => one<{ user_version: number }>("PRAGMA user_version")!.user_version;
  if (version() >= 6) return;
  atomically(() => {
    const before = version(), folder = path.join(ROOT, "templates"), files = (f: string) => fs.readdirSync(f).filter((x) => x.endsWith(".json"));
    if (before < 1) for (const a of files(folder)) insert(readJson<Input>(path.join(folder, a)));
    // Styles came later, in batches: whoever already had channels gets only the missing ones.
    for (const a of files(path.join(folder, "styles"))) {
      const { example, ...style } = readJson<Input>(path.join(folder, "styles", a)); // The example's scene stays in the template.
      run("INSERT OR IGNORE INTO styles (id, data) VALUES (?,?)", a.slice(0, -5), JSON.stringify({ colors: [], credit: "", ...style }));
      const has = JSON.parse(one<{ data: string }>("SELECT data FROM styles WHERE id=?", a.slice(0, -5))!.data) as Style;
      if (has.guide !== style.guide && untouched(has.guide)) run("UPDATE styles SET data=? WHERE id=?", JSON.stringify({ ...has, guide: style.guide }), a.slice(0, -5));
    }
    stock().exec("PRAGMA user_version=6");
  });
}

export function freeId(table: "groups" | "channels" | "styles", name: string) {
  const base = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || table.slice(0, -1);
  let id = base;
  for (let i = 2; one(`SELECT 1 FROM ${table} WHERE id=?`, id); i++) id = `${base}-${i}`;
  return id;
}
/** Reads the accepted fields and joins all errors in one message. */
export function reader(e: Input, allowed: string[]) {
  const errors = Object.keys(e).filter((k) => !allowed.includes(k)).map((k) => `Unknown field: ${k}.`);
  return {
    errors,
    text(k: string, name: string, max: number, required = false) {
      const v = e[k] ?? "";
      if (typeof v !== "string" || v.length > max) { errors.push(`${name} can have up to ${max} characters.`); return ""; }
      if (required && !v.trim()) errors.push(`Fill in ${name}.`);
      return v.replace(/\s+/g, " ").trim();
    },
    /** Like text, but keeps the paragraphs. */
    long(k: string, name: string, max: number) {
      const v = e[k] ?? "";
      if (typeof v !== "string" || v.length > max) { errors.push(`${name} can have up to ${max} characters.`); return ""; }
      return v.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    },
    list(k: string, name: string, max: number, isValid: (x: string) => boolean, minimum = 0) {
      const v = e[k] ?? [];
      if (!Array.isArray(v) || v.length > max || v.length < minimum || v.some((x) => typeof x !== "string" || !isValid(x))) { errors.push(minimum && Array.isArray(v) && !v.length ? `Choose at least one item in ${name}.` : `${name} contains something that isn't accepted.`); return []; }
      return [...new Set((v as string[]).map((x) => x.trim()).filter(Boolean))];
    },
    end() { if (errors.length) throw new UsageError(errors.join("\n")); },
  };
}
export const styleOf = (id: string) => { const s = one<Row>("SELECT * FROM styles WHERE id=?", id); return s ? { ...(JSON.parse(s.data) as Style), id, archived: Boolean(s.archived) } : null; };
const rule = (x: string) => x.length <= 300;
export function getGroup(e: Input): Omit<Group, "id" | "archived"> {
  const l = reader(e, ["name", "tone", "visual", "colors", "rules", "alwaysApprove"]);
  const g = { name: l.text("name", "the group name", 60, true), tone: l.text("tone", "the tone", 300, true), visual: l.text("visual", "the visual style", 600, true), colors: l.list("colors", "Colors", 6, (x) => /^#[0-9a-f]{6}$/i.test(x)), rules: l.list("rules", "Rules", 20, rule), alwaysApprove: l.list("alwaysApprove", "Approvals", 3, (x) => GATES.includes(x as Gate)) as Gate[] };
  l.end(); return g;
}
export function readChannelData(e: Input): Omit<Channel, "id" | "archived" | "group"> {
  const l = reader(e, ["name", "languages", "platforms", "tone", "visual", "rules", "style", "character"]);
  const c = { name: l.text("name", "the channel name", 60, true), languages: l.list("languages", "Languages", 20, (x) => Object.hasOwn(languages(), x), 1), platforms: l.list("platforms", "Platforms", 20, (x) => Object.hasOwn(platforms, x), 1), tone: l.text("tone", "the tone", 300), visual: l.text("visual", "the visual style", 600), rules: l.list("rules", "Rules", 20, rule), style: l.text("style", "the style", 60), character: l.long("character", "The character", 1000) };
  if (c.style && !styleOf(c.style)) l.errors.push(`Style "${c.style}" doesn't exist.`);
  l.end(); return c;
}
export function assertUniqueName(table: "groups" | "channels", name: string, id = "") {
  const same = all<Row>(`SELECT id, data FROM ${table}`).find((x) => x.id !== id && (JSON.parse(x.data) as { name: string }).name.toLowerCase() === name.toLowerCase());
  if (same) throw new UsageError(table === "groups" ? `There is already a group called "${name}". Check the archived ones too.` : `There is already a channel called "${name}". Check the archived ones too.`);
}
const groupExists = (id: string) => { const g = one<Row>("SELECT * FROM groups WHERE id=?", id); if (!g) throw new UsageError(`Group "${id}" doesn't exist.`); return g; };
const channelExists = (id: string) => { const c = one<Row>("SELECT * FROM channels WHERE id=?", id); if (!c) throw new UsageError(`Channel "${id}" doesn't exist. See yours with: node factory.ts channels`); return c; };

function insertChannel(group: string, e: Input) {
  const c = readChannelData(e); assertUniqueName("channels", c.name);
  const id = freeId("channels", c.name);
  run("INSERT INTO channels (id, group_id, data) VALUES (?,?,?)", id, group, JSON.stringify(c));
  return id;
}
function insert({ channels = [], ...e }: Input) {
  const g = getGroup(e); assertUniqueName("groups", g.name);
  if (!Array.isArray(channels) || channels.length > 50 || channels.some((c) => typeof c !== "object" || !c || Array.isArray(c))) throw new UsageError("channels must be a list of up to 50 channels.");
  const id = freeId("groups", g.name);
  run("INSERT INTO groups (id, data) VALUES (?,?)", id, JSON.stringify(g));
  for (const c of channels) insertChannel(id, c as Input);
  return id;
}

/** Creates the group and, if they come along, its channels. Either everything goes in or nothing does. */
export function createGroup(e: Input) { prepare(); return atomically(() => insert(e)); }
export function updateGroup(id: string, e: Input) {
  prepare(); groupExists(id);
  const g = getGroup(e); assertUniqueName("groups", g.name, id);
  run("UPDATE groups SET data=? WHERE id=?", JSON.stringify(g), id);
}
export function createChannel({ group, ...e }: Input) {
  prepare();
  if (groupExists(String(group ?? "")).archived) throw new UsageError("This group is archived. Restore it first.");
  return atomically(() => insertChannel(String(group), e));
}
export function updateChannel(id: string, { group, ...e }: Input) {
  prepare(); channelExists(id); groupExists(String(group ?? ""));
  const c = readChannelData(e); assertUniqueName("channels", c.name, id);
  run("UPDATE channels SET group_id=?, data=? WHERE id=?", String(group), JSON.stringify(c), id);
}
/** Archiving hides without deleting: videos and lessons stay, and it can be restored. */
export function archive(kind: "groups" | "channels", id: string, yes: boolean) {
  prepare(); (kind === "groups" ? groupExists : channelExists)(id);
  run(`UPDATE ${kind} SET archived=? WHERE id=?`, yes ? 1 : 0, id);
}

/** Deletes for good what was never used. Anything with something inside can only be archived. */
export function removeEmpty(kind: "groups" | "channels", id: string) {
  prepare(); (kind === "groups" ? groupExists : channelExists)(id);
  atomically(() => {
    if (kind === "groups") { if (one("SELECT 1 FROM channels WHERE group_id=? LIMIT 1", id)) throw new UsageError("This group still has channels, so it can't be deleted."); return run("DELETE FROM groups WHERE id=?", id); }
    if (one("SELECT 1 FROM videos WHERE json_extract(request,'$.channel')=? LIMIT 1", id) || one("SELECT 1 FROM accounts WHERE channel=? LIMIT 1", id) || one("SELECT 1 FROM lessons WHERE channel=? LIMIT 1", id) || fs.existsSync(path.join(dataFolder(), "channels", id))) throw new UsageError("This channel has videos, accounts or a launch kit, so it can't be deleted. It can stay archived.");
    run("DELETE FROM settings WHERE key IN (?,?)", `rhythm ${id}`, `plan sent ${id}`); run("DELETE FROM channels WHERE id=?", id);
  });
}

export function listGroups(): (Group & { channels: Channel[] })[] {
  prepare();
  const sorted = <T extends { name: string }>(l: T[]) => l.sort((a, b) => a.name.localeCompare(b.name, "en"));
  const channels = sorted(all<Row>("SELECT * FROM channels").map((c) => ({ ...(JSON.parse(c.data) as Channel), id: c.id, group: c.group_id, archived: Boolean(c.archived) })));
  return sorted(all<Row>("SELECT * FROM groups").map((g) => ({ ...(JSON.parse(g.data) as Group), id: g.id, archived: Boolean(g.archived), channels: channels.filter((c) => c.group === g.id) })));
}
/** With a style, the look comes from it. Without one, from what the channel or the group says. */
export function getChannel(id: string, allowArchived = false, style?: string): ReadyChannel {
  prepare();
  const c = channelExists(id), g = groupExists(c.group_id);
  if (!allowArchived && (c.archived || g.archived)) throw new UsageError(`The channel "${id}" is archived. Restore it to create videos.`);
  const channel = JSON.parse(c.data) as Channel, group = JSON.parse(g.data) as Group, s = styleOf(style ?? channel.style ?? "");
  return { name: channel.name, group: group.name, tone: channel.tone || group.tone, style: s?.id ?? "", visual: s?.visual ?? (channel.visual || group.visual), guide: s?.guide ?? "", handwritten: Boolean(s?.handwritten), globe: Boolean(s?.globe), character: channel.character ?? "", colors: s?.colors.length ? s.colors : group.colors, rules: [...group.rules, ...channel.rules], alwaysApprove: group.alwaysApprove, fallback: { languages: channel.languages, platforms: channel.platforms } };
}
