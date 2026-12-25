// Drawing styles. A style says how the scenes look and move; a channel may have a usual one, and each video may use another.
import fs from "node:fs";
import path from "node:path";
import { check, generateVideo, snapshot } from "../composition/hyperframes.ts";
import { compose, projectFolder } from "../composition/compose.ts";
import { momentsOf, PANEL } from "../composition/globe.ts";
import { parseScene } from "../composition/scene.ts";
import { askPlan, extractJson, instructions } from "./ai.ts";
import { dataFolder, ROOT, save, videoFolder } from "./config.ts";
import { all, one, run } from "./database.ts";
import { execute, ffmpeg } from "./process.ts";
import { freeId, prepare, reader } from "./registry.ts";
import { prepareRequest } from "./request.ts";
import { UsageError, type Format, type GlobeStop, type Style } from "./types.ts";

type Input = Record<string, unknown>;
interface Row { id: string; data: string; archived: number }
const LIMITS = "Limits in characters: name 60, visual 600, guide 8000.";

export function readStyle(e: Input): Omit<Style, "id" | "archived"> {
  const l = reader(e, ["name", "visual", "guide", "colors", "credit", "handwritten", "globe"]);
  const s = { name: l.text("name", "the style name", 60, true), visual: l.text("visual", "the look", 600, true), guide: l.long("guide", "The drawing guide", 8000), colors: l.list("colors", "Colors", 6, (x) => /^#[0-9a-f]{6}$/i.test(x)), credit: l.text("credit", "the source", 300), handwritten: e.handwritten === true, globe: e.globe === true };
  if (e.handwritten !== undefined && typeof e.handwritten !== "boolean") l.errors.push("handwritten accepts true or false.");
  if (e.globe !== undefined && typeof e.globe !== "boolean") l.errors.push("globe accepts true or false.");
  if (s.handwritten && s.globe) l.errors.push("Choose either handwritten words or the globe.");
  l.end(); return s;
}
const exists = (id: string) => { prepare(); const s = one<Row>("SELECT * FROM styles WHERE id=?", id); if (!s) throw new UsageError(`Style "${id}" doesn't exist.`); return s; };
function assertUnique(name: string, id = "") {
  if (all<Row>("SELECT id, data FROM styles").some((x) => x.id !== id && (JSON.parse(x.data) as Style).name.toLowerCase() === name.toLowerCase())) throw new UsageError(`There is already a style called "${name}". Check the archived ones too.`);
}
export function createStyle(e: Input) {
  prepare(); const s = readStyle(e); assertUnique(s.name);
  const id = freeId("styles", s.name);
  run("INSERT INTO styles (id, data) VALUES (?,?)", id, JSON.stringify(s));
  return id;
}
export function updateStyle(id: string, e: Input) { exists(id); const s = readStyle(e); assertUnique(s.name, id); run("UPDATE styles SET data=? WHERE id=?", JSON.stringify(s), id); }
export function archiveStyle(id: string, yes: boolean) { exists(id); run("UPDATE styles SET archived=? WHERE id=?", yes ? 1 : 0, id); }
/** Kept apart from the styles, so that editing one doesn't lose it. */
const favorites = (): string[] => JSON.parse(one<{ value: string }>("SELECT value FROM settings WHERE key='favorite_styles'")?.value ?? "[]");
export function favoriteStyle(id: string, yes: boolean) {
  exists(id); const l = favorites().filter((x) => x !== id); if (yes) l.push(id);
  run("INSERT INTO settings VALUES ('favorite_styles',?) ON CONFLICT DO UPDATE SET value=excluded.value", JSON.stringify(l));
}
/** Favorites first, then by name. */
export function listStyles() {
  prepare(); const liked = new Set(favorites());
  return all<Row>("SELECT * FROM styles").map((x) => ({ ...(JSON.parse(x.data) as Style), id: x.id, archived: Boolean(x.archived), favorite: liked.has(x.id), example: exampleVersion(x.id), drawing: drawing.has(x.id), problem: problems.get(x.id) ?? null })).sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name, "en"));
}

// ---------- Suggestion and import ----------
/** Only GitHub, and only over https: an address typed on the screen must not reach other machines on the person's network. */
export function baseAddress(text: string): string | null {
  if (!/^https?:\/\/\S+$/.test(text)) return null;
  const u = new URL(text), parts = u.pathname.split("/").filter(Boolean);
  if (u.protocol === "https:" && !u.port && !u.username && u.hostname === "raw.githubusercontent.com" && parts.length > 3 && /\.(md|txt)$/i.test(u.pathname)) return `https://raw.githubusercontent.com/${parts.join("/")}`;
  if (u.protocol === "https:" && !u.port && !u.username && u.hostname === "github.com" && (parts[2] === "tree" || parts[2] === "blob") && parts.length > 4) {
    const file = [parts[0], parts[1], ...parts.slice(3)].join("/");
    if (parts[2] === "tree") return `https://raw.githubusercontent.com/${file}/STYLE.md`;
    if (/\.(md|txt)$/i.test(file)) return `https://raw.githubusercontent.com/${file}`;
  }
  throw new UsageError("Only links to a style on GitHub can be opened from here: a .md or .txt file, or a folder with a STYLE.md. For another site, copy the text of the style and paste it.");
}
async function download(address: string) {
  let r: Response;
  try { r = await fetch(address, { redirect: "error", signal: AbortSignal.timeout(20_000) }); } catch { throw new UsageError("Couldn't open the link. Check your internet connection and try again."); }
  if (!r.ok) throw new UsageError(r.status === 404 ? "There is no style text at this link. Link to the .md file, or to a folder that has a STYLE.md." : `GitHub answered with error ${r.status}. Try again later.`);
  const text = await r.text();
  if (text.length > 60_000) throw new UsageError("This text is too long for a style. Paste only the part that describes the look.");
  return text;
}
/** From an idea, a pasted text or a GitHub link. Saves nothing. */
export async function suggestStyle(input: string) {
  const typed = input.trim();
  if (typed.length < 5 || typed.length > 60_000) throw new UsageError("Write an idea, paste the text of a style or paste a GitHub link.");
  const address = baseAddress(typed), base = address ? await download(address) : typed.length > 400 ? typed : null;
  prepare();
  const names = all<Row>("SELECT data FROM styles").map((x) => (JSON.parse(x.data) as Style).name);
  const read = (text: string) => {
    const j = extractJson(text) as Input, s = readStyle({ name: j.name, visual: j.visual, guide: j.guide, colors: j.colors, credit: address ? typed.slice(0, 300) : "" });
    if (!s.guide) throw new Error("Fill in guide.");
    if (s.colors.length && s.colors.length !== 5) throw new Error("colors must be empty or have 5 different colors in the format #RRGGBB");
    assertUnique(s.name); return s;
  };
  return askPlan(instructions("style", ""), `${base ? `Adapt this base text into a style:\n<base>\n${base}\n</base>` : `The person's idea for a style:\n${typed}`}\n\nReply with JSON only: {"name": "", "visual": "", "guide": "paragraphs separated by \\n", "colors": []}\n${LIMITS}\nNames already in use: ${names.join(", ") || "none"}`, read);
}

// ---------- Example ----------
const drawing = new Set<string>(), problems = new Map<string, string>();
const PALETTE = ["#FFC93C", "#5A46C8", "#FF6B57", "#16A394", "#1B1B3A"], SECONDS = 4;
const own = (id: string) => path.join(dataFolder(), "styles", id, "example.jpg"), included = (id: string) => path.join(ROOT, "templates/styles", `${id}.jpg`);
export const exampleFile = (id: string) => { if (!/^[a-z0-9-]+$/.test(id)) return null; return [own(id), included(id)].find((f) => fs.existsSync(f)) ?? null; };
/** Changes with the picture, so that the browser doesn't show an old one. */
const exampleVersion = (id: string) => { const f = exampleFile(id); return f && Math.round(fs.statSync(f).mtimeMs); };

/** What tells the AI how to draw, in a video or in an example. */
/** Where the words go in a handwritten scene. The factory alternates, so that the scenes don't all look the same. */
export type Words = "below" | "above";
const ROOM: Record<Words, string> = {
  below: `- Portrait: the words go in the middle. Keep the box from 60 to 960 px across and from 900 to 1420 px down empty. The main drawing goes above it, between 80 and 1000 px across and 110 and 870 px down, at least 850 px wide and 600 px high. Two drawings are stacked there, each at least 650 px wide. From 1440 px down to 1870 px there is a second, large part of the same scene across the whole width, such as the ground, a pile, tools, water or a row of the object. It is there from the first second to the last. The platforms cover part of it, so no face goes there and nothing the viewer needs.
- Landscape: keep the box from 1040 to 1740 px across empty. The drawings go on the left, between 160 and 1000 px across and 130 and 950 px down.`,
  above: `- Portrait: the words go at the top. Keep the box from 50 to 1030 px across and from 120 to 590 px down empty. The drawing goes below it and is huge: between 60 and 1020 px across and from 620 down to 1870 px, at least 900 px wide and 1000 px high. Faces, and what the line is about, stay above 1450 px. Bodies, bases, walls and the ground continue down to the frame, because the platforms cover part of what is below.
- Landscape: keep the box from 180 to 880 px across empty. The drawings go on the right, between 920 and 1760 px across and 130 and 950 px down.`,
};
/** A handwritten style has no captions: the words belong to the drawing, so they need their own room. */
const handwriting = (words: Words) => `
Lettering, which replaces the usual rules for fonts, texts and captions, and what the guide says about where the words go:
- The factory writes the words, always large and in the same place. You never draw a text, and never use data-text or api.text.
- Call api.write("t1", start, end, { color, key, line }) once for each on-screen text, with the colors of the words, of the key words and of the line under them. It writes the text from \`start\`, when the voice says it, and wipes it at \`end\`. Leave \`end\` as undefined for the last one. The first text starts in the first 0.5 s.
- There is no caption box in this scene.
${ROOM[words]}
- Before a new drawing comes in, wipe the previous one, unless the line links them.
- The board is never bare. The outline of the main thing is there within 0.8 s, and a new drawing shows its outline within 0.5 s of the wipe. What the wipe doesn't concern stays. The whole last picture is ready at least 2 s before the end, and only small movements go on.
- Take another framing than the previous scene had: after a view of the whole place, come close to one object; after an object, a large face with a feeling or two things side by side. The biggest drawing of the scene belongs to its strongest word.`;
/** Over a globe, the AI only draws what goes inside a frame. */
const ON_GLOBE = `
This drawing goes inside a framed panel, which replaces the usual rules for texts, captions, safe areas and the sizes of portrait and landscape:
- The scene is always ${PANEL.w} px wide and ${PANEL.h} px high, in every format: api.W and api.H. Use fixed positions inside it, and one <svg viewBox="0 0 ${PANEL.w} ${PANEL.h}"> for the picture.
- The factory draws the frame, the map behind it, the words and the numbers, and opens and closes the panel. Draw no border, title, caption, letter, number, label, map or globe, and never use data-text or api.text.
- Fill the whole panel, corner to corner. The main thing is large, whole, near the middle and at least 40 px from the edges.`;
export const describeStyle = (s: { visual: string; guide: string; colors: string[]; handwritten?: boolean; globe?: boolean }, words: Words = "below") => `Visual style: ${s.visual}.\nColors: ${s.colors.join(", ")}${s.guide ? `\nDrawing guide, to be followed within the technical rules:\n${s.guide}` : ""}${s.handwritten ? handwriting(words) : ""}${s.globe ? ON_GLOBE : ""}`;

interface Sample { line: string; visual: string; screen: Record<string, string>; globe?: GlobeStop }
const SAMPLE: Sample = { line: "A small boat crosses three kilometers of sea and finds an island.", visual: "one person in a small boat on the sea at sunset, reaching out toward an island with a lighthouse. By second 3 everything is in place", screen: { title: "Land!", distance: "3 km" } };
/** Most styles share one scene, which makes them easy to compare. An included style may bring one that suits it better. */
const sampleOf = (id: string) => { const f = path.join(ROOT, "templates/styles", `${id}.json`); return (fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as { example?: Sample }).example : null) ?? SAMPLE; };

/** Draws one scene apart from any video, on the same path as a video, and takes a picture of it. Returns the serious problems that were left. "alone" lets the caller take turns in the browser. */
export async function drawSample(o: { project: string; id: string; style: Pick<Style, "visual" | "guide" | "colors" | "handwritten" | "globe">; sample: Sample; seconds: number; format?: Format; output: string; /** Where to leave the moving scene too. */ video?: string; ask: (message: string, read: (text: string) => string) => Promise<string>; alone?: <T>(fn: () => Promise<T>) => Promise<T> }) {
  const { project, id, style: s, seconds, format = "16:9", alone = (fn) => fn() } = o, { line, visual, screen, globe = s.globe ? { countries: ["PRT"], lon: -9.1, lat: 38.7, pin: true, panel: "drawing" as const } : undefined } = o.sample;
  const folder = videoFolder(project), at = (...x: string[]) => path.join(folder, ...x);
  const ask = (extra = "") => o.ask(`ID: example\n${describeStyle({ ...s, colors: s.colors.length ? s.colors : PALETTE })}\nScene 1 of 1.\n\nRequested visual: ${visual}, in a rich composition that shows the style at its best.\nDuration: ${seconds.toFixed(2)} s\nLines:\n0.00s "${line}"${s.globe ? `\nThe panel opens at ${momentsOf(globe!, undefined, seconds, [{ start: 0 }]).opens!.toFixed(2)} s.` : `\nOn-screen texts: ${JSON.stringify(screen)}`}${extra}`, (t) => { const html = (t.match(/```(?:html)?\s*\n([\s\S]*?)```/)?.[1] ?? t).trim(); parseScene(html, "example"); return html; });
  fs.rmSync(folder, { recursive: true, force: true });
  save(at("script.en-US.json"), { title: "Example", description: "", tags: [], sources: [], scenes: [{ id: "example", line, visual: "", origin: "code", screen, ...(s.globe ? { globe } : {}) }] });
  save(at("voice/en-US/timings.json"), { language: "en-US", duration: seconds, scenes: [{ id: "example", start: 0, end: seconds }], captions: [{ start: 0, end: seconds, text: line }] });
  await execute(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", String(seconds), at("voice/en-US/full.wav")]);
  const p = { ...prepareRequest({ channel: one<{ id: string }>("SELECT id FROM channels LIMIT 1")?.id ?? "", topic: "Example", languages: ["en-US"], platforms: [format === "9:16" ? "tiktok" : "youtube"], style: id }, true) };
  const first = await ask(); save(at("scenes/example.html"), first);
  const serious = () => alone(async () => (await check(await compose(project, p, "en-US", format), format, ["example"])).filter((x) => x.serious));
  let found = await serious();
  if (found.length) {
    const before = found;
    save(at("scenes/example.html"), await ask(`\n\nCurrent scene, to be corrected:\n${first}\n\nThe automatic check found these problems. Fix the real ones and keep the rest:\n${[...new Set(found.map((x) => `- ${x.message} ${x.tip}`))].slice(0, 12).join("\n")}`));
    found = await serious();
    if (found.length > before.length) { save(at("scenes/example.html"), first); await compose(project, p, "en-US", format); found = before; }
  }
  const made = projectFolder(project, "en-US", format), png = await alone(() => snapshot(made, seconds - 0.5, at("shot")));
  await execute(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-i", png, "-vf", format === "9:16" ? "scale=540:-2" : "scale=960:-2", "-q:v", "4", at("example.jpg")]);
  fs.mkdirSync(path.dirname(o.output), { recursive: true }); fs.renameSync(at("example.jpg"), o.output);
  if (o.video) await alone(() => generateVideo(made, o.video!, true));
  fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return found;
}
/** Draws one real scene in the style and keeps a picture of it. */
export async function makeExample(id: string): Promise<void> {
  const row = exists(id), s = JSON.parse(row.data) as Style;
  if (drawing.has(id)) return;
  drawing.add(id); problems.delete(id);
  // A sibling of the videos folder, so that the example never shows up as a video.
  try { await drawSample({ project: path.join("..", "styles", id, "work"), id, style: s, sample: sampleOf(id), seconds: SECONDS, output: own(id), ask: (m, read) => askPlan(instructions("scene", ""), m, read) }); }
  catch (e) { problems.set(id, (e as Error).message); throw e; } finally { drawing.delete(id); }
}
