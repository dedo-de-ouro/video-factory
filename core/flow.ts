// Who does each step and how. The general choices are the starting point of every new video, and each video can have its own.
import { aiById, aiOf, defaultAi } from "./ais.ts";
import { languages } from "./config.ts";
import { one, run } from "./database.ts";
import { styleOf } from "./registry.ts";
import { UsageError, type Gate, type VideoRequest } from "./types.ts";

export const ROLES = ["script", "translation", "scenes", "review"] as const;
export type Role = (typeof ROLES)[number];
export const PACES = { slow: -12, normal: 0, fast: 12 }, PAUSES = { short: 0.2, normal: 0.45, long: 0.9 };
export const VISIBILITIES = ["", "private", "unlisted", "public", "none"];
const GATES: Gate[] = ["script", "preview", "publishing"];
/** "ais" has the id of a registered AI in each role; without one, the default does it. "notes" has what the person wants in each step. */
export interface Flow {
  ais: Partial<Record<Role, string>>; notes: Partial<Record<Role, string>>; style: string; voices: Record<string, string>;
  pace: keyof typeof PACES; pause: keyof typeof PAUSES; approve: Gate[]; ready: "wait" | "create"; visibility: string;
}
const USUAL: Flow = { ais: {}, notes: {}, style: "", voices: {}, pace: "normal", pause: "normal", approve: GATES, ready: "wait", visibility: "" };

export function general(): Flow {
  const f = one<{ value: string }>("SELECT value FROM settings WHERE key='flow'")?.value;
  return { ...structuredClone(USUAL), ...(f ? JSON.parse(f) as Partial<Flow> : {}) };
}
const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Keeps only the known choices. An empty text goes back to the usual. */
export function readChanges(x: Record<string, unknown>, now: Flow): Flow {
  const f = structuredClone(now), fail = (m: string) => { throw new UsageError(m); };
  for (const [k, v] of Object.entries(x)) {
    if (k === "ais" || k === "notes" || k === "voices") {
      if (!object(v)) fail(`${k} must be an object.`);
      for (const [name, value] of Object.entries(v as object)) {
        const text = typeof value === "string" ? value.trim() : value === null ? "" : fail(`${k} accepts only texts.`) as never;
        if (k === "voices" ? !languages()[name] || (text && !Object.hasOwn(languages()[name].voices, text)) : !ROLES.includes(name as Role)) fail(`${k} doesn't accept ${name}.`);
        if (k === "ais" && text && !aiById(text)) fail("This AI isn't on the list.");
        if (text.length > 4000) fail("The text can have up to 4000 characters.");
        if (text) (f[k] as Record<string, string>)[name] = text; else delete (f[k] as Record<string, string>)[name];
      }
    } else if (k === "style") { if (typeof v !== "string" || (v && (!styleOf(v) || styleOf(v)!.archived))) fail("Choose a style from the list."); f.style = v as string; }
    else if (k === "pace") { if (!Object.hasOwn(PACES, String(v))) fail("pace accepts slow, normal or fast."); f.pace = v as Flow["pace"]; }
    else if (k === "pause") { if (!Object.hasOwn(PAUSES, String(v))) fail("pause accepts short, normal or long."); f.pause = v as Flow["pause"]; }
    else if (k === "approve") { if (!Array.isArray(v) || v.some((g) => !GATES.includes(g as Gate))) fail("approve accepts script, preview and publishing."); f.approve = GATES.filter((g) => (v as Gate[]).includes(g)); }
    else if (k === "ready") { if (v !== "wait" && v !== "create") fail("ready accepts wait or create."); f.ready = v as Flow["ready"]; }
    else if (k === "visibility") { if (!VISIBILITIES.includes(v as string)) fail("Choose who can watch: private, unlisted or public."); f.visibility = v as string; }
    else fail(`Unknown field: ${k}.`);
  }
  return f;
}
export function changeGeneral(x: Record<string, unknown>) {
  const f = readChanges(x, general());
  run("INSERT INTO settings VALUES ('flow',?) ON CONFLICT DO UPDATE SET value=excluded.value", JSON.stringify(f));
}
const providerFor = (f: Flow, role: Role) => (aiById(f.ais[role]) ?? defaultAi()).provider;
/** The part of a request that comes from these choices. The style stays out: without one, the channel decides. */
export const asRequest = (f: Flow) => ({ providers: Object.fromEntries(ROLES.map((r) => [r, providerFor(f, r)])) as Record<Role, string>, notes: f.notes, voices: f.voices, pace: f.pace, pause: f.pause, approve: f.approve, visibility: f.visibility });
/** The choices a video already has, to be shown and changed like the general ones. */
export const flowOf = (p: VideoRequest, held: boolean): Flow => ({
  ais: Object.fromEntries(ROLES.flatMap((r) => { const a = aiOf(p.providers[r]); return a ? [[r, a.id]] : []; })), notes: p.notes ?? {}, style: p.style, voices: p.voices ?? {},
  pace: p.pace ?? "normal", pause: p.pause ?? "normal", approve: p.approve, ready: held ? "wait" : "create", visibility: p.visibility ?? "",
});
/** Adds what the person wrote for this step to what is sent to the AI. */
export const noteFor = (p: VideoRequest, role: Role) => (p.notes?.[role] ? `\n\nWhat the person wants in this step. Follow it, within the format and the technical rules:\n${p.notes[role]}` : "");
export const generalView = () => { const f = general(), d = defaultAi().id; return { ...f, ais: Object.fromEntries(ROLES.map((r) => [r, aiById(f.ais[r])?.id ?? d])), chosen: Object.fromEntries(ROLES.map((r) => [r, Boolean(aiById(f.ais[r]))])) }; };
