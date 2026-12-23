import fs from "node:fs";
import path from "node:path";
import { approvedLessons } from "../learning/lessons.ts";
import { providers, separate } from "../providers/index.ts";
import { ROOT } from "./config.ts";
import { run, now, one } from "./database.ts";
import { recordPlan } from "./progress.ts";
import { UsageError, type VideoRequest } from "./types.ts";

export const skills = () => fs.readdirSync(path.join(ROOT, "skills")).filter((s) => fs.existsSync(path.join(ROOT, "skills", s, "SKILL.md")));
/** The skill's instructions plus the lessons approved for the channel. */
export function instructions(skill: string, channel: string) {
  const body = fs.readFileSync(path.join(ROOT, "skills", skill, "SKILL.md"), "utf8").replace(/^---[\s\S]*?---\s*/, "");
  const l = approvedLessons(skill, channel);
  return l.length ? `${body}\n## Lessons for this channel\n${l.map((x) => `- ${x}`).join("\n")}\n` : body;
}

export const spent = (id: string) => one<{ t: number | null }>("SELECT SUM(usd) t FROM spending WHERE video=?", id)?.t ?? 0;
export function recordCost(id: string, step: string, provider: string, usd: number) {
  if (usd > 0) run("INSERT INTO spending VALUES (?,?,?,?,?)", id, step, provider, usd, now());
}
/** Blocks paid use that doesn't fit the request's limit. An unknown cost only passes while there is budget left. */
export function authorize(id: string, p: VideoRequest, expectedCost: number | null, label: string) {
  const used = spent(id), remaining = p.limit_usd - used;
  if (remaining <= 0 || (expectedCost ?? 0) > remaining + 1e-9) {
    const left = Math.max(0, remaining).toFixed(2), price = expectedCost === null ? `${label} costs an amount the provider doesn't say in advance, and US$ ${left} is left in the limit.` : `${label} costs about US$ ${expectedCost.toFixed(2)}, and US$ ${left} is left in the limit.`;
    throw new UsageError(`${price} Raise it with: node factory.ts limit ${id} <amount>`);
  }
}

export interface AIRequest { video: string; request: VideoRequest; step: string; role: "script" | "scenes" | "translation" | "review"; skill: string; message: string; search?: boolean; images?: string[] }
export async function ask(o: AIRequest): Promise<string> {
  const name = o.request.providers[o.role], { provider, model } = separate(name), target = providers.text[provider];
  if (target.isPaid(model, o.search)) authorize(o.video, o.request, null, target.isPaid(model) ? `Text by ${name}` : `Web search by ${name}`);
  const r = await target.generate({ system: instructions(o.skill, o.request.channel), message: o.message, model, search: o.search, images: o.images });
  recordCost(o.video, o.step, name, r.usd); recordPlan(o.video, r.plan);
  return r.text;
}

/** Asks for a reply, checks it and, if it is wrong, sends the error back for the AI to fix once. */
export async function askChecked<T>(o: AIRequest, read: (text: string) => T | Promise<T>): Promise<T> {
  let reply = await ask(o);
  try { return await read(reply); } catch (e) {
    reply = await ask({ ...o, message: `${o.message}\n\n---\nYour previous reply was:\n${reply.slice(0, 60_000)}\n\nIt was rejected:\n${(e as Error).message}\n\nReply again, complete and corrected.` });
    try { return await read(reply); } catch (e2) { throw new Error(`The AI didn't give a valid reply: ${(e2 as Error).message}`); }
  }
}
/** For help outside a video, where there is no spending limit: only uses AIs with no charge per use. Gives the AI one chance to fix a wrong reply. */
export async function askPlan<T>(system: string, message: string, read: (text: string) => T): Promise<T> {
  const target = [providers.text["claude-code"], providers.text.codex].find((p) => !p.ready() && !p.isPaid());
  if (!target) throw new UsageError("This needs Claude Code or Codex installed and signed in to a plan, without a paid API key.");
  const reply = async (m: string) => { const r = await target.generate({ system, message: m }); recordPlan(null, r.plan); return r.text; };
  const first = await reply(message);
  try { return read(first); } catch (e) {
    const second = await reply(`${message}\n\n---\nYour previous reply was:\n${first.slice(0, 130_000)}\n\nIt was rejected:\n${(e as Error).message}\n\nReply again, complete and corrected.`);
    try { return read(second); } catch (e2) { throw new UsageError(`The AI didn't give a valid reply. Try again. ${(e2 as Error).message}`); }
  }
}
export function extractJson(text: string): unknown {
  const i = text.indexOf("{"), f = text.lastIndexOf("}");
  if (i < 0 || f < i) throw new Error("The reply has no JSON object.");
  try { return JSON.parse(text.slice(i, f + 1)); } catch (e) { throw new Error(`Invalid JSON: ${(e as Error).message}`); }
}
