// The AIs the person registered. Each one is a provider with a model, a name and, when it is paid, how much it may spend per video.
import crypto from "node:crypto";
import { codexModels, signInProblem } from "../providers/agents.ts";
import { providers, separate } from "../providers/index.ts";
import { all, one, run } from "./database.ts";
import { UsageError } from "./types.ts";

/** "text" writes and translates; "video" draws the scenes and reviews. Null does both. */
export type Kind = "text" | "video" | null;
export interface Ai { id: string; name: string; provider: string; limit_usd: number; sees: boolean | null; kind: Kind }
interface Row extends Omit<Ai, "sees"> { sees: number | null; removed: number }
/** Picks the best free model of OpenRouter at the time of use. */
export const BEST_FREE = "openrouter/best:free";
const FIRST: Ai[] = [
  { id: "claude", name: "Claude", provider: "claude-code", limit_usd: 0, sees: true, kind: null },
  { id: "codex", name: "Codex", provider: "codex", limit_usd: 0, sees: true, kind: null },
  { id: "free", name: "Best free", provider: BEST_FREE, limit_usd: 0, sees: true, kind: null },
];
const setting = (key: string) => one<{ value: string }>("SELECT value FROM settings WHERE key=?", key)?.value;
const rows = () => {
  if (!one("SELECT 1 FROM ais")) for (const a of FIRST) run("INSERT INTO ais (id, name, provider, limit_usd, sees) VALUES (?,?,?,?,1)", a.id, a.name, a.provider, a.limit_usd);
  return all<Row>("SELECT * FROM ais ORDER BY rowid");
};
const active = () => rows().filter((a) => !a.removed);
const missing = (provider: string) => providers.text[separate(provider).provider]?.ready() ?? null;

const KIND_OF: Record<string, Kind> = { script: "text", translation: "text", scenes: "video", review: "video" };
/** If the person keeps this AI for this kind of job. */
export const fits = (a: { kind: Kind }, role: string) => !a.kind || a.kind === KIND_OF[role];

/** Who does what nobody changed, so it does every kind of job. Without a choice, Claude; without Claude on this computer, Codex. */
export function defaultAi(): Row {
  const l = active().filter((a) => !a.kind), chosen = l.find((a) => a.id === setting("default_ai"));
  return chosen ?? l.find((a) => a.provider === "claude-code" && !missing(a.provider)) ?? l.find((a) => a.provider === "codex" && !missing(a.provider)) ?? l[0];
}
/** A removed AI gives its place to the default one. */
export const aiById = (id?: string) => active().find((a) => a.id === id) ?? null;
export const aiOf = (provider: string) => active().find((a) => a.provider === provider) ?? null;
/** Models to choose from in an AI that uses a plan. One registered with its own model has nothing to choose. */
export interface Model { id: string; name: string }
const MODELS: Record<string, Model[]> = { "claude-code": [{ id: "opus", name: "Opus" }, { id: "sonnet", name: "Sonnet" }, { id: "haiku", name: "Haiku" }], codex: [] };
const modelsOf = (provider: string): Model[] => (Object.hasOwn(MODELS, provider) ? MODELS[provider] : []);
/** The AI of a choice: the id of a registered one, or that id and a model, such as "claude:haiku". */
export function aiFor(choice?: string): Row | null {
  const [id, model] = (choice ?? "").split(/:(.*)/s), a = aiById(id);
  if (!a || model === undefined) return a;
  if (!Object.hasOwn(MODELS, a.provider) || !/^[\w.-]+$/.test(model)) return null;
  return { ...a, name: `${a.name} ${modelsOf(a.provider).find((m) => m.id === model)?.name ?? model}`, provider: `${a.provider}/${model}` };
}
/** The way back: the choice that gives this provider. */
export function choiceOf(provider: string): string | null {
  const { provider: from, model } = separate(provider), a = aiOf(provider);
  return a?.id ?? (model && Object.hasOwn(MODELS, from) && aiOf(from) ? `${aiOf(from)!.id}:${model}` : null);
}
/** Why the free ones can't be used now, or null. */
export const freeProblem = () => missing(BEST_FREE) ?? (aiOf(BEST_FREE) ? null : "Best free of the day isn't on the list. Register it on the AIs screen.");
/** Who takes the place of a crowded free AI: the default one, or another that uses a plan. Never one that charges per use. */
export function standIn(): Row | null {
  const plan = (a: Row) => !a.kind && separate(a.provider).provider !== "openrouter" && !missing(a.provider), d = defaultAi();
  return plan(d) ? d : active().find(plan) ?? null;
}
/** What this AI may spend in each video. Null when the video's own limit is the one that counts. */
export const ownLimit = (provider: string) => aiOf(provider)?.limit_usd || null;
export const withOwnLimit = () => active().filter((a) => a.limit_usd > 0);

// Asking each program if it is signed in takes a moment, so the answer is kept for a while.
const checked = new Map<string, { at: number; problem: string | null }>();
async function problemOf(provider: string, fresh = false) {
  const name = separate(provider).provider, last = checked.get(name);
  const lacking = missing(provider);
  if (lacking || (last && !fresh && Date.now() - last.at < 60_000)) return lacking ?? last!.problem;
  const problem = await signInProblem(name);
  checked.set(name, { at: Date.now(), problem });
  return problem;
}
const view = (a: Row) => {
  const { provider, model } = separate(a.provider), t = providers.text[provider];
  return { id: a.id, name: a.name, provider: a.provider, limit_usd: a.limit_usd, sees: a.sees === null ? null : Boolean(a.sees), kind: a.kind, models: modelsOf(a.provider), isDefault: a.id === defaultAi().id, paid: provider === "openrouter" && t.isPaid(model), paidSearch: provider === "openrouter", problem: missing(a.provider) ?? checked.get(provider)?.problem ?? null };
};
/** With what is known now. It never waits for a program. */
export const listAis = () => active().map(view);
let asked = 0;
/** The models change rarely, so once an hour is enough. */
async function askModels() {
  if (missing("codex") || Date.now() - asked < (MODELS.codex.length ? 3_600_000 : 60_000)) return;
  asked = Date.now(); const l = await codexModels(); if (l.length) MODELS.codex = l;
}
export async function checkAis() { await askModels(); await Promise.all([...new Set(active().map((a) => a.provider))].map((p) => problemOf(p))); return listAis(); }

/** The steps this AI was chosen for, by hand or by the economy mode. */
function usedIn(id: string) {
  const f = JSON.parse(setting("flow") ?? "{}") as { ais?: Record<string, string>; economy?: { on: boolean; roles: string[] } };
  return Object.keys(KIND_OF).filter((r) => (f.economy?.on && f.economy.roles.includes(r) ? aiOf(BEST_FREE)?.id : aiFor(f.ais?.[r])?.id) === id);
}
function read(x: Record<string, unknown>, id: string | null): Omit<Ai, "id"> {
  const name = String(x.name ?? "").replace(/\s+/g, " ").trim(), provider = String(x.provider ?? "").trim(), limit = Number(x.limit_usd ?? 0), others = active().filter((a) => a.id !== id);
  const { provider: from, model } = separate(provider);
  if (!name || name.length > 40) throw new UsageError("Give this AI a name with up to 40 characters.");
  if (others.some((a) => a.name.toLowerCase() === name.toLowerCase())) throw new UsageError("There is already an AI with this name.");
  if (!Object.hasOwn(providers.text, from) || !/^[\w.:/-]+$/.test(provider) || (from === "openrouter" && !model)) throw new UsageError("Choose where the AI comes from and its model.");
  const same = others.find((a) => a.provider === provider);
  if (same) throw new UsageError(`This model is already on the list, as ${same.name}.`);
  if (!(limit >= 0 && limit <= 100)) throw new UsageError("The spending per video goes from 0 to 100 dollars.");
  if (from === "openrouter" && providers.text.openrouter.isPaid(model) && !limit) throw new UsageError("This model is paid. Say how much it may spend per video.");
  if (x.kind !== undefined && !["text", "video", "both"].includes(x.kind as string)) throw new UsageError("kind accepts text, video or both.");
  const kind = x.kind === undefined ? (id && aiById(id)?.kind) || null : x.kind === "both" ? null : x.kind as Kind;
  if (kind && id) {
    if (x.isDefault === true || defaultAi().id === id) throw new UsageError("The default AI does every job, so it stays in both lists.");
    if (usedIn(id).some((r) => !fits({ kind }, r))) throw new UsageError("This AI still does a step of the other list. In By job, choose another AI for that step first.");
  }
  return { name, provider, limit_usd: from === "openrouter" ? limit : 0, sees: typeof x.sees === "boolean" ? x.sees : null, kind };
}
/** Asks for one word. It is the only way to know that the account, the model and the internet work together. */
export async function testAi(provider: string) {
  const { provider: from, model } = separate(provider), problem = await problemOf(provider, true);
  if (problem) throw new UsageError(problem);
  try { await providers.text[from].generate({ system: "You answer connection tests.", message: "Reply only with the word OK.", model }); }
  catch (e) { throw new UsageError(`The AI didn't answer the test. ${(e as Error).message.slice(0, 300)}`); }
}
/** Only goes to the list after answering. */
export async function addAi(x: Record<string, unknown>) {
  read(x, null); await testAi(String(x.provider).trim());
  const a = read(x, null), id = crypto.randomBytes(4).toString("hex");
  run("INSERT INTO ais (id, name, provider, limit_usd, sees, kind) VALUES (?,?,?,?,?,?)", id, a.name, a.provider, a.limit_usd, a.sees === null ? null : a.sees ? 1 : 0, a.kind);
  return id;
}
const need = (id: string) => aiById(id) ?? (() => { throw new UsageError("This AI isn't on the list."); })();
export async function updateAi(id: string, x: Record<string, unknown>) {
  const before = need(id), a = read(x, id);
  if (a.provider !== before.provider) { await testAi(a.provider); need(id); read(x, id); }
  run("UPDATE ais SET name=?, provider=?, limit_usd=?, sees=?, kind=? WHERE id=?", a.name, a.provider, a.limit_usd, a.provider === before.provider ? before.sees : a.sees === null ? null : a.sees ? 1 : 0, a.kind, id);
  if (x.isDefault === true) run("INSERT INTO settings VALUES ('default_ai',?) ON CONFLICT DO UPDATE SET value=excluded.value", id);
}
/** The steps keep the choice, so putting it back brings everything back. */
export function removeAi(id: string, removed: unknown) {
  if (typeof removed !== "boolean") throw new UsageError("Set removed to true or false.");
  const a = rows().find((x) => x.id === id);
  if (!a) throw new UsageError("This AI isn't on the list.");
  if (removed && defaultAi().id === id) throw new UsageError("This is the default AI. Choose another default first.");
  if (!removed && active().some((x) => x.id !== id && (x.provider === a.provider || x.name.toLowerCase() === a.name.toLowerCase()))) throw new UsageError("There is already an AI with this name.");
  run("UPDATE ais SET removed=? WHERE id=?", removed ? 1 : 0, id);
}
