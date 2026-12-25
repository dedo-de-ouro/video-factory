// Everything a person needs to open the channel on each platform. The accounts are opened by the person: no platform lets a program do it.
import fs from "node:fs";
import path from "node:path";
import { askPlan, extractJson, instructions } from "./ai.ts";
import { dataFolder, languages, readJson, save } from "./config.ts";
import { getChannel } from "./registry.ts";
import { UsageError } from "./types.ts";

/** Checked in December 2026. TikTok shows longer limits to some accounts; this is the one that works for everyone. */
export const OPENING: Record<string, { bio: number; steps: { id: string; text: string; url?: string }[] }> = {
  youtube: { bio: 1000, steps: [{ id: "account", text: "Create the channel", url: "https://www.youtube.com/channel_switcher" }, { id: "name", text: "Set the name and handle" }, { id: "photo", text: "Upload the picture and the cover" }, { id: "bio", text: "Paste the description" }] },
  tiktok: { bio: 80, steps: [{ id: "account", text: "Create the account", url: "https://www.tiktok.com/signup" }, { id: "name", text: "Set the name and handle" }, { id: "photo", text: "Upload the picture" }, { id: "bio", text: "Paste the bio" }] },
  instagram: { bio: 150, steps: [{ id: "account", text: "Create the account", url: "https://www.instagram.com/accounts/emailsignup/" }, { id: "name", text: "Set the name and handle" }, { id: "photo", text: "Upload the picture" }, { id: "bio", text: "Paste the bio" }] },
};
interface Texts { names: string[]; handles: string[]; bios: Record<string, string>; ideas: string[] }
interface Kit extends Texts { photo: string; cover: string; done: string[]; created: string }

const texts = (v: unknown, name: string, n: number, max: number, isValid = (_: string) => true) => {
  const l = Array.isArray(v) ? v.map((x) => String(x).replace(/\s+/g, " ").trim()) : [];
  if (l.length !== n || new Set(l.map((x) => x.toLowerCase())).size !== n || l.some((x) => !x || x.length > max || !isValid(x))) throw new Error(`${name} must be a list of ${n} different valid texts of up to ${max} characters`);
  return l;
};
export function readTexts(reply: string): Texts {
  const j = extractJson(reply) as Record<string, unknown>, b = (j.bios ?? {}) as Record<string, unknown>;
  // These rules fit the three platforms, so the same handle can be used everywhere.
  const handles = texts((Array.isArray(j.handles) ? j.handles : []).map((x) => String(x).replace(/^@/, "").toLowerCase()), "handles", 5, 24, (x) => /^[a-z][a-z0-9._]+[a-z0-9_]$/.test(x) && !x.includes(".."));
  const bios = Object.fromEntries(Object.entries(OPENING).map(([k, o]) => {
    const t = typeof b[k] === "string" ? (b[k] as string).trim() : "";
    if (!t || [...t].length > o.bio) throw new Error(`bios.${k} must have 1 to ${o.bio} characters; it has ${[...t].length}`);
    return [k, t];
  }));
  return { names: texts(j.names, "names", 3, 30), handles, bios, ideas: texts(j.ideas, "ideas", 5, 200) };
}

const TAGS = new Set("svg g defs path circle ellipse rect line polyline polygon linearGradient radialGradient stop clipPath mask pattern use title text tspan".split(" "));
/** Only shapes get through: no code, no files and no addresses. The size comes from here, not from the AI. */
export function readSvg(svg: string, w: number, h: number, allowText: boolean) {
  if (svg.length > 60_000) throw new Error("the drawing is too large");
  const open: string[] = []; let end = 0, shapes = 0;
  for (const m of svg.matchAll(/<(\/?)([A-Za-z]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/g)) {
    const [all, closing, tag, attributes, alone] = m;
    if (/[<>]/.test(svg.slice(end, m.index))) break;
    end = m.index + all.length;
    if (!TAGS.has(tag) || (!allowText && (tag === "text" || tag === "tspan"))) throw new Error(`the element <${tag}> isn't allowed`);
    if (/\son\w+\s*=|javascript:|url\s*\(\s*['"]?(?!#)/i.test(attributes) || /href\s*=\s*["'](?!#)/i.test(attributes)) throw new Error(`<${tag}> has an attribute that isn't allowed`);
    if (closing) { if (open.pop() !== tag) throw new Error(`</${tag}> closes the wrong element`); } else { if (!alone) open.push(tag); if (!["svg", "g", "defs", "title"].includes(tag)) shapes++; }
  }
  if (end !== svg.length || open.length || !svg.startsWith("<svg") || (svg.match(/<svg/g)?.length ?? 0) !== 1) throw new Error("the drawing must be one complete <svg>, with no comments");
  if (shapes < 3) throw new Error("the drawing is empty");
  if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i.test(svg)) throw new Error("the drawing has a loose &");
  return svg.replace(/^<svg[^>]*>/, `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">`);
}
/** The channel's character, which every scene copies. Without ids, copies don't clash. */
export function readCharacter(reply: string) {
  const svg = reply.match(/<svg[\s\S]*<\/svg>/)?.[0] ?? "";
  if (svg.length > 14_000) throw new Error(`the drawing has ${svg.length} characters; use up to 12,000`);
  if (/\sid\s*=/i.test(svg)) throw new Error("the drawing can't have ids");
  for (const c of ["head", "torso", "arm-left", "arm-right", "leg-left", "leg-right"]) if (!new RegExp(`class=["'][^"']*\\b${c}\\b`).test(svg)) throw new Error(`the group with class ${c} is missing`);
  return readSvg(svg, 400, 800, false);
}
export function readArt(reply: string) {
  const l = reply.match(/<svg[\s\S]*?<\/svg>/g) ?? [];
  if (l.length !== 2) throw new Error("reply with exactly two <svg>: the picture and then the cover");
  const read = (name: string, i: number, w: number, h: number, t: boolean) => { try { return readSvg(l[i], w, h, t); } catch (e) { throw new Error(`${name}: ${(e as Error).message}`); } };
  return { photo: read("picture", 0, 800, 800, false), cover: read("cover", 1, 2560, 1440, true) };
}

const working = new Map<string, Promise<void>>();
/** The channels having their kit made now. */
export const kitsNow = () => [...new Set([...working.keys()].map((file) => path.basename(path.dirname(file))))];
const where = (channel: string, language: string) => {
  const c = getChannel(channel, true);
  if (!Object.hasOwn(languages(), language)) throw new UsageError(`Language "${language}" doesn't exist.`);
  return { c, file: path.join(dataFolder(), "channels", channel, `kit.${language}.json`) };
};
export function getKit(channel: string, language = "") {
  const c = getChannel(channel, true), chosen = language || c.fallback.languages[0], { file } = where(channel, chosen);
  return { id: channel, name: c.name, language: chosen, languages: c.fallback.languages, opening: OPENING, working: working.has(file), kit: fs.existsSync(file) ? readJson<Kit>(file) : null };
}
/** A second request while the first one is running waits for the same result. */
export function makeKit(channel: string, language: string): Promise<void> {
  const { c, file } = where(channel, language), running = working.get(file);
  if (running) return running;
  const about = `Channel: ${c.name}\nGroup: ${c.group}\nTone: ${c.tone}\nVisual style: ${c.visual}\n${c.character ? `Recurring character: ${c.character}\n` : ""}Colors: ${c.colors.join(", ")}\nRules:\n${c.rules.map((r) => `- ${r}`).join("\n")}`, system = instructions("launch", channel);
  const job = Promise.all([
    askPlan(system, `${about}\n\nWrite the texts in ${languages()[language].name}. Reply with JSON only:\n{"names": [3 display names of up to 30 characters, the first being "${c.name}" if it fits], "handles": [5 handles of 3 to 24 characters: lowercase letters without accents, digits, periods and underscores, starting with a letter and not ending with a period], "bios": {"youtube": "2 or 3 short paragraphs, up to 1000 characters", "tiktok": "up to 80 characters", "instagram": "up to 150 characters"}, "ideas": [5 topics for the first videos, up to 200 characters]}`, readTexts),
    askPlan(system, `${about}\n\nDraw the picture and the cover. Reply with exactly two <svg> elements, in this order, and nothing else:\n1. Picture: viewBox="0 0 800 800", no text.\n2. Cover: viewBox="0 0 2560 1440". The symbol and everything that matters stay between x 520 and 2040 and between y 520 and 920; the rest is a simple background that can be cut off. The only text allowed is the channel name, "${c.name}", in <text> with font-family="Arial Black, Arial, sans-serif" and a size that surely fits.\nUse only: ${[...TAGS].join(", ")}. Fill in colors with attributes. No <style>, comments, images, filters or external addresses. Close every element.`, readArt),
  ]).then(([t, art]) => save(file, { ...t, ...art, done: fs.existsSync(file) ? readJson<Kit>(file).done : [], created: new Date().toISOString() })).finally(() => working.delete(file));
  working.set(file, job);
  return job;
}
/** Remembers which steps the person has already done on each platform. */
export function markStep(channel: string, language: string, platform: string, step: string, done: boolean) {
  const { file } = where(channel, language);
  if (!fs.existsSync(file)) throw new UsageError("Create the kit first.");
  if (!Object.hasOwn(OPENING, platform) || !OPENING[platform].steps.some((s) => s.id === step)) throw new UsageError("This step doesn't exist.");
  const kit = readJson<Kit>(file), key = `${platform}/${step}`;
  save(file, { ...kit, done: [...kit.done.filter((x) => x !== key), ...(done ? [key] : [])] });
}
