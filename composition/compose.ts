import fs from "node:fs";
import path from "node:path";
import { platforms } from "../platforms/index.ts";
import { ROOT, save, readJson, videoFolder } from "../core/config.ts";
import { execute, ffmpeg } from "../core/process.ts";
import { getChannel } from "../core/registry.ts";
import { plainTexts } from "../core/script.ts";
import type { Format, VideoRequest, Script, Timings } from "../core/types.ts";
import { globeLayer, momentsOf, PANEL, panelScene, placeBefore } from "./globe.ts";
import { objectTime, placeOnScreen, satelliteScene } from "./satellite.ts";
import { parseScene } from "./scene.ts";

/** The handwritten lettering, with the letters of most European languages. */
const HAND = ["latin", "latin-ext"].map((x) => `patrick-hand-${x}-400-normal.woff2`);

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
// Inside <script>, "<" must become an escape so that a text can't close the tag.
const data = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
const n = (v: number) => Number(v.toFixed(3));
/** No network: the page only uses what is in its own folder. */
const POLICY = "default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self' data: blob:; form-action 'none'; frame-src 'none'; object-src 'none'";

export const projectFolder = (id: string, language: string, f: Format) => path.join(videoFolder(id), "composition", `${language}-${f.replace(":", "x")}`);
export const mediaFile = (id: string, scene: string, f: Format, origin: string) => path.join(videoFolder(id), "scenes", `${scene}-${f.replace(":", "x")}.${{ image: "png", satellite: "json", museum: "jpg" }[origin] ?? "mp4"}`);

/** The drawing that opens the video, before the satellite. */
export const objectFile = (id: string, scene: string) => path.join(videoFolder(id), "scenes", `${scene}-object.html`);
/** Which place the words had when the scene was drawn. */
const wordsOf = (html: string) => /^<!-- words: (above|below) -->/.exec(html)?.[1];
/** The lines of one scene, in the time of the scene. */
export const linesOf = (t: Timings, i: number) => { const { start, end } = t.scenes[i]; return t.captions.filter((l) => l.start >= start - 1e-6 && l.start < end - 1e-6).map((l) => ({ start: l.start - start, end: l.end - start, text: l.text })); };

/** The opening with an object, when the script has one and it is already drawn. */
const openingOf = (r: Script, t: Timings, i: number, base: string) => { const c = r.scenes[i], file = path.join(base, "scenes", `${c.id}-object.html`); return c.origin === "satellite" && c.object && fs.existsSync(file) ? { file, until: objectTime(linesOf(t, i), n(t.scenes[i].end - t.scenes[i].start)) } : null; };

/** Builds a HyperFrames project for one language and one format. */
export async function compose(id: string, p: VideoRequest, language: string, format: Format): Promise<string> {
  const base = videoFolder(id), platform = projectFolder(id, language, format), [W, H] = format === "9:16" ? [1080, 1920] : [1920, 1080];
  const r = readJson<Script>(path.join(base, `script.${language}.json`)), t = readJson<Timings>(path.join(base, "voice", language, "timings.json")), t0 = readJson<Timings>(path.join(base, "voice", p.languages[0], "timings.json"));
  fs.rmSync(platform, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  fs.mkdirSync(path.join(platform, "assets"), { recursive: true }); fs.mkdirSync(path.join(platform, "compositions"));
  fs.copyFileSync(path.join(ROOT, "node_modules/gsap/dist/gsap.min.js"), path.join(platform, "assets/gsap.min.js"));
  fs.copyFileSync(path.join(import.meta.dirname, "stage.js"), path.join(platform, "assets/stage.js"));
  fs.copyFileSync(path.join(base, "voice", language, "full.wav"), path.join(platform, "assets/voice.wav"));

  const { handwritten: hand, globe } = getChannel(p.channel, true, p.style);
  if (!hand) for (const c of r.scenes) c.screen = plainTexts(c.screen);
  if (hand) for (const f of HAND) fs.copyFileSync(path.join(ROOT, "node_modules/@fontsource/patrick-hand/files", f), path.join(platform, "assets", f));
  const faces = hand ? HAND.map((f, i) => `@font-face{font-family:"Patrick Hand";font-weight:400;src:url(assets/${f}) format("woff2")${i ? ";unicode-range:U+0100-02BA,U+1E00-1EFF" : ""}}`).join("") : "";

  const scenes: Record<string, object> = {}, hosts: string[] = [], dives: string[] = [];
  /** From the map, the camera falls into the place and the next scene is born there. The map stays a little longer, behind it. */
  const diveAfter = (i: number) => (!globe && r.scenes[i]?.origin === "satellite" && r.scenes[i + 1] && r.scenes[i + 1].origin !== "satellite" ? n(Math.min(0.6, (t.scenes[i + 1].end - t.scenes[i + 1].start) / 5)) : 0);
  // The style is nested in the scene's stage, so it doesn't leak into the others.
  const add = (name: string, { style, body, script }: { style: string; body: string; script: string }, start: number, seconds: number, after = 0, born = false) => {
    const stays = n(seconds + after);
    save(path.join(platform, "compositions", `${name}.html`), `<template>
<style>#stage-${name}{position:absolute;inset:0;overflow:hidden;font-family:"Inter"} #stage-${name}{${style}}</style>
<div id="scene-${name}-root" data-composition-id="scene-${name}" data-width="${W}" data-height="${H}" data-duration="${stays}" style="position:absolute;inset:0"><div id="stage-${name}">${body}</div></div>
<script>(() => { const Factory = window.FactoryStage("${name}");
${script}
})();</script>
</template>`);
    hosts.push(`<div id="scene-${name}" class="clip" data-composition-id="scene-${name}" data-composition-src="compositions/${name}.html" data-start="${n(start)}" data-duration="${stays}" data-track-index="${born ? 2 : 0}"${born ? ' style="z-index:1"' : ""} data-track-kind="graphics" data-width="${W}" data-height="${H}"></div>`);
  };
  for (const [i, c] of r.scenes.entries()) {
    const { start, end } = t.scenes[i], real = n(end - start), b = t0.scenes[i], duration = n(b.end - b.start), k = duration / real;
    const lines = t.captions.filter((l) => l.start >= start - 1e-6 && l.start < end - 1e-6).map((l) => ({ start: n((l.start - start) * k), end: n((l.end - start) * k), text: l.text }));
    const after = diveAfter(i), born = diveAfter(i - 1) > 0;
    if (after) dives.push(`FactoryDive(tl,"#scene-${c.id}","#scene-${r.scenes[i + 1].id}",${n(end)},${placeOnScreen(mediaFile(id, c.id, format, c.origin)).map(n).join()},${after});`);
    const panel = globe && c.globe?.panel === "drawing";
    scenes[c.id] = { base: duration, real, texts: c.screen, lines, ...(panel ? { W: PANEL.w, H: PANEL.h, leaves: i < r.scenes.length - 1 } : {}) };
    // The globe already shows this scene.
    if (globe && c.globe && !panel) continue;
    let inner: { style: string; body: string; script: string };
    if (c.origin === "code") {
      const html = fs.readFileSync(path.join(base, "scenes", `${c.id}.html`), "utf8"); inner = parseScene(html, c.id);
      if (hand) Object.assign(scenes[c.id]!, { words: wordsOf(html) });
    } else if (c.origin === "satellite") {
      inner = satelliteScene(mediaFile(id, c.id, format, c.origin), c.id, c.screen, path.join(platform, "assets"));
      const opening = openingOf(r, t, i, base), first = opening ? objectTime(linesOf(t0, i), duration) : 0;
      if (opening) {
        // The object fills the frame first. The satellite is a scene that starts after it.
        const inPart = (from: number, to: number, scale: number) => linesOf(t, i).filter((l) => l.start >= from - 1e-3 && l.start < to - 1e-3).map((l) => ({ start: n((l.start - from) * scale), end: n((Math.min(l.end, to) - from) * scale), text: l.text }));
        const name = `${c.id}-object`, html = fs.readFileSync(opening.file, "utf8"), until = opening.until, rest = n(real - until);
        scenes[name] = { base: first, real: until, texts: c.screen.hook ? { t1: c.screen.hook } : {}, lines: inPart(0, until, first / until), ...(hand ? { words: wordsOf(html) } : {}) };
        add(name, parseScene(html, name), start, until);
        scenes[c.id] = { base: n(duration - first), real: rest, texts: c.screen, lines: inPart(until, real, (duration - first) / rest) };
        add(c.id, inner, start + until, rest, after);
        continue;
      }
    }
    else if (c.origin === "museum") inner = museumScene(mediaFile(id, c.id, format, c.origin), c.id, c.screen, path.join(platform, "assets"), format);
    else inner = await mediaScene(id, c.id, c.origin, format, real, platform, W, H);
    if (panel) inner = panelScene(inner, c.id, momentsOf(c.globe!, placeBefore(r, i), real, lines.map((l) => ({ start: l.start / k }))).opens! * k, format);
    const media = c.origin === "image" || c.origin === "video" || c.origin === "stock", texts = media ? Object.keys(c.screen).map((x) => `<div class="strip"><span data-text="${x}"></span></div>`).join("") : "";
    const style = media ? `${inner.style} .strips{position:absolute;${format === "9:16" ? "left:120px;right:300px;bottom:910px" : "left:200px;right:200px;bottom:120px"};display:grid;gap:14px} .strip span{display:inline-block;padding:12px 26px;border-radius:16px;background:#10131CE6;color:#fff;font:900 56px/1.15 "Inter"}` : inner.style;
    const script = media ? `Factory.scene((tl, api) => { tl.fromTo(api.q(".zoom"), { scale: 1 }, { scale: 1.08, duration: api.duration, ease: "none" }, 0); tl.fromTo(api.q(".strip"), { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: .4, stagger: .25 }, .3); });` : inner.script;
    add(c.id, { style, body: `${inner.body}${texts && `<div class="strips">${texts}</div>`}`, script }, start, real, after, born);
  }
  if (globe) {
    save(path.join(platform, "compositions/factory-globe.html"), await globeLayer(r, t, format, platform, language));
    hosts.unshift(`<div id="factory-globe" class="clip" data-composition-id="factory-globe" data-composition-src="compositions/factory-globe.html" data-start="0" data-duration="${n(t.duration)}" data-track-index="9" data-track-kind="graphics" data-width="${W}" data-height="${H}"></div>`);
  }
  // In portrait, the TikTok, Reels and Shorts buttons cover everything below 1250 px and the right side.
  const burned = p.platforms.some((d) => platforms[d].format === format && platforms[d].burnedCaptions);
  // Where the words are already written in the drawing, captions would say them twice.
  const written = (l: { start: number }) => (hand || globe) && r.scenes.some((c, i) => l.start >= t.scenes[i].start - 1e-6 && l.start < (c.origin === "code" ? t.scenes[i].end : hand && c.screen.hook ? t.scenes[i].start + (openingOf(r, t, i, base)?.until ?? 0) : 0) - 1e-3);
  const captions = burned ? t.captions.map((l, i) => { if (written(l)) return ""; const end = Math.min(l.end + 0.3, t.captions[i + 1]?.start ?? t.duration); return `<div id="caption-${i}" class="clip caption" data-start="${n(l.start)}" data-duration="${n(end - l.start)}" data-track-index="1"><span>${esc(l.text)}</span></div>`; }) : [];
  save(path.join(platform, "index.html"), `<!doctype html>
<html lang="${language}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><title>${esc(r.title)}</title>
<style>${faces}body{margin:0}#root{position:relative;width:${W}px;height:${H}px;overflow:hidden;background:#000}#root>.clip{position:absolute;inset:0}
#root>.caption{inset:${format === "9:16" ? "1030px 300px 672px 120px" : "850px 260px 108px"};display:grid;place-items:center;z-index:10}.caption span{padding:16px 30px;border-radius:24px;background:#10131CF2;color:#fff;font:900 ${format === "9:16" ? 50 : 56}px/1.2 "Inter";text-align:center;text-wrap:balance}</style>
<script src="assets/gsap.min.js"></script><script>window.DATA=${data({ W, H, scenes })};</script><script src="assets/stage.js"></script>${globe ? '<script src="assets/globe-data.js"></script><script src="assets/globe.js"></script>' : ""}</head>
<body><div id="root" data-composition-id="primary" data-start="0" data-width="${W}" data-height="${H}" data-duration="${n(t.duration)}">
${hosts.join("\n")}
${captions.join("\n")}
<audio id="voice" src="assets/voice.wav" data-start="0" data-duration="${n(t.duration)}" data-track-index="5"></audio>
</div><script>{const tl=window.__timelines["primary"]=gsap.timeline({paused:true}).set({},{},${n(t.duration)});${dives.join("")}}</script></body></html>`);
  return platform;
}

/** One real object: large, sharp and slowly closer, over a blurred copy of the same picture. */
function museumScene(input: string, scene: string, screen: Record<string, string>, assets: string, f: Format) {
  const name = `${scene}.jpg`, tall = f === "9:16";
  fs.copyFileSync(input, path.join(assets, name));
  const fade = (to: string) => `linear-gradient(to ${to},transparent,#000 10%,#000 86%,transparent)`, size = Math.round(Math.min(84, 720 / (0.72 * Math.max(1, (screen.name ?? "").length)))), small = size < 46;
  return {
    style: `background:#26262c;.back,.frame,.label{position:absolute}.back{inset:-80px;width:calc(100% + 160px);height:calc(100% + 160px);object-fit:cover;filter:blur(40px) brightness(.55)}.frame{${tall ? "left:60px;top:450px;width:960px;height:650px" : "left:860px;top:110px;width:860px;height:700px"};display:flex;align-items:center;justify-content:center}.object{max-width:100%;max-height:100%;-webkit-mask-image:${fade("bottom")},${fade("right")};mask-image:${fade("bottom")},${fade("right")};-webkit-mask-composite:source-in;mask-composite:intersect}.label{left:${tall ? 120 : 200}px;top:${tall ? 310 : 300}px;width:${tall ? 720 : 600}px;display:grid;justify-items:start;gap:16px;opacity:0}.name{font-family:"Archivo Black";font-size:${small ? 52 : size}px;line-height:1.05;color:#fff;text-shadow:0 6px 30px #000a}.date{padding:13px 20px;border-radius:12px;background:#FFC93C;color:#1B1B3A;font:700 44px/1 "Inter"}`,
    body: `<img class="back" src="assets/${name}" alt=""><div class="frame"><img class="object" src="assets/${name}" alt=""></div><div class="label"><span class="name" data-text="name"></span>${screen.date ? '<span class="date" data-text="date"></span>' : ""}</div>`,
    script: `Factory.scene((tl, api) => { tl.fromTo(api.q(".object"), { scale: 1 }, { scale: 1.12, duration: api.duration, ease: "none" }, 0); tl.fromTo(api.q(".label"), { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: .45 }, .25); });`,
  };
}

async function mediaScene(id: string, scene: string, origin: string, f: Format, dur: number, platform: string, W: number, H: number) {
  const input = mediaFile(id, scene, f, origin), image = origin === "image", name = `${scene}.${image ? "png" : "mp4"}`, output = path.join(platform, "assets", name);
  if (image) fs.copyFileSync(input, output);
  // Repeats the clip until it covers the line and fills the screen without distortion.
  else await execute(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-stream_loop", "-1", "-i", input, "-t", String(dur), "-an", "-vf", `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=30`, "-c:v", "libx264", "-crf", "17", "-preset", "fast", "-pix_fmt", "yuv420p", "-g", "30", output]);
  const body = image ? `<div class="zoom"><img src="assets/${name}" alt=""></div>` : `<video id="${scene}-clip" class="clip" src="assets/${name}" muted playsinline data-start="0" data-duration="${dur}" data-track-index="0"></video>`;
  return { style: ".zoom{position:absolute;inset:0} img,video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}", body, script: "" };
}
