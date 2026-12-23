// Drawing styles. A style says how the scenes look and move; a channel may have a usual one, and each video may use another.
import fs from "node:fs";
import path from "node:path";
import { check, snapshot } from "../composition/hyperframes.ts";
import { compose } from "../composition/compose.ts";
import { parseScene } from "../composition/scene.ts";
import { askPlan, extractJson, instructions } from "./ai.ts";
import { dataFolder, ROOT, save, videoFolder } from "./config.ts";
import { all, one, run } from "./database.ts";
import { execute, ffmpeg } from "./process.ts";
import { freeId, prepare, reader } from "./registry.ts";
import { prepareRequest } from "./request.ts";
import { UsageError, type Style } from "./types.ts";

type Input = Record<string, unknown>;
interface Row { id: string; data: string; archived: number }
const LIMITS = "Limits in characters: name 60, visual 600, guide 8000.";

export function readStyle(e: Input): Omit<Style, "id" | "archived"> {
  const l = reader(e, ["name", "visual", "guide", "colors", "credit"]);
  const s = { name: l.text("name", "the style name", 60, true), visual: l.text("visual", "the look", 600, true), guide: l.long("guide", "The drawing guide", 8000), colors: l.list("colors", "Colors", 6, (x) => /^#[0-9a-f]{6}$/i.test(x)), credit: l.text("credit", "the source", 300) };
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
export function listStyles() {
  prepare();
  return all<Row>("SELECT * FROM styles").map((x) => ({ ...(JSON.parse(x.data) as Style), id: x.id, archived: Boolean(x.archived), example: exampleVersion(x.id), drawing: drawing.has(x.id), problem: problems.get(x.id) ?? null })).sort((a, b) => a.name.localeCompare(b.name, "en"));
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
export const describeStyle = (s: { visual: string; guide: string; colors: string[] }) => `Visual style: ${s.visual}.\nColors: ${s.colors.join(", ")}${s.guide ? `\nDrawing guide, to be followed within the technical rules:\n${s.guide}` : ""}`;

interface Sample { line: string; visual: string; screen: Record<string, string> }
const SAMPLE: Sample = { line: "A small boat crosses three kilometers of sea and finds an island.", visual: "one person in a small boat on the sea at sunset, reaching out toward an island with a lighthouse. By second 3 everything is in place", screen: { title: "Land!", distance: "3 km" } };
/** Most styles share one scene, which makes them easy to compare. An included style may bring one that suits it better. */
const sampleOf = (id: string) => { const f = path.join(ROOT, "templates/styles", `${id}.json`); return (fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as { example?: Sample }).example : null) ?? SAMPLE; };

/** Draws one real scene in the style and keeps a picture of it. It goes through the same path as a video. */
export async function makeExample(id: string): Promise<void> {
  const row = exists(id), s = JSON.parse(row.data) as Style;
  if (drawing.has(id)) return;
  drawing.add(id); problems.delete(id);
  // A sibling of the videos folder, so that the example never shows up as a video.
  const project = path.join("..", "styles", id, "work"), folder = videoFolder(project), at = (...x: string[]) => path.join(folder, ...x), { line, visual, screen } = sampleOf(id);
  try {
    const ask = (extra = "") => askPlan(instructions("scene", ""), `ID: example\n${describeStyle({ ...s, colors: s.colors.length ? s.colors : PALETTE })}\nScene 1 of 1.\n\nRequested visual: ${visual}, in a rich composition that shows the style at its best.\nDuration: ${SECONDS.toFixed(2)} s\nLines:\n0.00s "${line}"\nOn-screen texts: ${JSON.stringify(screen)}${extra}`, (t) => { const html = (t.match(/```(?:html)?\s*\n([\s\S]*?)```/)?.[1] ?? t).trim(); parseScene(html, "example"); return html; });
    fs.rmSync(folder, { recursive: true, force: true });
    save(at("script.en-US.json"), { title: "Example", description: "", tags: [], sources: [], scenes: [{ id: "example", line, visual: "", origin: "code", screen }] });
    save(at("voice/en-US/timings.json"), { language: "en-US", duration: SECONDS, scenes: [{ id: "example", start: 0, end: SECONDS }], captions: [{ start: 0, end: SECONDS, text: line }] });
    await execute(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", String(SECONDS), at("voice/en-US/full.wav")]);
    const p = { ...prepareRequest({ channel: one<{ id: string }>("SELECT id FROM channels LIMIT 1")?.id ?? "", topic: "Example", languages: ["en-US"], platforms: ["youtube"] }, true) };
    const first = await ask(); save(at("scenes/example.html"), first);
    const serious = async () => (await check(await compose(project, p, "en-US", "16:9"), "16:9", ["example"])).filter((x) => x.serious);
    const found = await serious();
    if (found.length) {
      save(at("scenes/example.html"), await ask(`\n\nCurrent scene, to be corrected:\n${first}\n\nThe automatic check found these problems. Fix the real ones and keep the rest:\n${[...new Set(found.map((x) => `- ${x.message} ${x.tip}`))].slice(0, 12).join("\n")}`));
      if ((await serious()).length > found.length) { save(at("scenes/example.html"), first); await compose(project, p, "en-US", "16:9"); }
    }
    const png = await snapshot(at("composition/en-US-16x9"), SECONDS - 0.5, at("shot"));
    await execute(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-i", png, "-vf", "scale=960:-2", "-q:v", "4", at("example.jpg")]);
    fs.renameSync(at("example.jpg"), own(id));
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (e) { problems.set(id, (e as Error).message); throw e; } finally { drawing.delete(id); }
}
