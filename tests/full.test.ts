// Takes a request through every step with a fake OpenRouter. Spends nothing and deletes everything at the end.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ffmpeg, findChrome } from "../core/process.ts";

test("from request to files, with 2 languages, 2 formats and 3 scene origins", { timeout: 400_000 }, async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-full-")), t = (n: string) => path.join(data, n);
  const ff = (...a: string[]) => execFileSync(ffmpeg("ffmpeg"), ["-v", "error", "-y", ...a]);
  ff("-f", "lavfi", "-i", "sine=frequency=220:duration=1.2", t("v.mp3")); ff("-f", "lavfi", "-i", "color=0x5A46C8:s=640x360", "-frames:v", "1", t("i.png")); ff("-f", "lavfi", "-i", "testsrc=s=640x360:r=24:d=1", "-pix_fmt", "yuv420p", t("c.mp4"));
  const script = { title: "Test </script> & co", description: "D", tags: ["a test"], sources: [{ claim: "a", url: "math" }], scenes: ["code", "image", "video"].map((origin, i) => ({ id: `c${i}`, line: "This is a line.", visual: "x", origin, screen: { title: `Text </script> ${i}` } })) };
  const scene = '```html\n<style>.f{position:absolute;inset:0;background:#FFC93C}.t{position:absolute;left:200px;top:400px;font:900 70px "Archivo Black";color:#1B1B3A}</style><div class="f"></div><div class="t" data-text="title"></div><script>Factory.scene((tl, api) => { tl.fromTo(api.q(".t"), { y: 80 }, { y: 0, duration: .5 }, api.line(0).start); });</script>\n```';
  const calls: Record<string, number> = {}; let failVideo = true, drawn = 0, copied = 0;
  const character = `<svg viewBox="0 0 400 800">${["head", "torso", "arm-left", "arm-right", "leg-left", "leg-right"].map((c) => `<g class="${c}"><rect width="9" height="9"/></g>`).join("")}</svg>`;
  const s = http.createServer(async (req, res) => {
    let body = ""; for await (const p of req) body += p;
    const route = req.url!.replace("/api/v1", "").split("?")[0], j = (o: unknown) => res.end(JSON.stringify(o)); calls[route] = (calls[route] ?? 0) + 1;
    const here = `http://127.0.0.1:${(s.address() as { port: number }).port}/api/v1`;
    if (route === "/chat/completions") {
      const { messages } = JSON.parse(body), systemText = messages[0].content as string; if (systemText.includes("You draw the recurring character")) drawn++; if (body.includes("copy this drawing")) copied++;
      const text = systemText.includes("You draw the recurring character") ? character : systemText.includes("You write scripts") ? JSON.stringify(script) : systemText.includes("You adapt") ? JSON.stringify({ ...script, title: "Test" }) : systemText.includes("You evaluate") ? '{"hook":80,"clarity":80,"visual":80,"pacing":80,"originality":80,"problems":[]}' : scene;
      return j({ choices: [{ message: { content: text } }], usage: { cost: 0.01 } });
    }
    if (route === "/audio/speech") return res.end(fs.readFileSync(t("v.mp3")));
    if (route === "/images") return j({ data: [{ b64_json: fs.readFileSync(t("i.png"), "base64") }], usage: { cost: 0.02 } });
    if (route === "/videos/models") return j({ data: [{ id: "x/v", supported_durations: [4], pricing_skus: { duration_seconds: "0.05" } }] });
    if (route === "/videos") return j({ id: "1", polling_url: `${here}/videos/1` });
    if (route === "/videos/1") { if (failVideo) { failVideo = false; res.statusCode = 500; return res.end("drop"); } return j({ status: "completed", unsigned_urls: [`${here}/videos/1/content`], usage: { cost: 0.2 } }); }
    if (route === "/videos/1/content") return res.end(fs.readFileSync(t("c.mp4")));
    res.statusCode = 404; res.end();
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { FACTORY_DATA: data, OPENROUTER_API_KEY: "test", OPENROUTER_API_ORIGIN: `http://127.0.0.1:${(s.address() as { port: number }).port}`, FACTORY_WAIT_MS: "20" });
  const { create, advance, approve, getVideo, limit } = await import("../core/factory.ts"), { closeDatabase } = await import("../core/database.ts");
  try {
    const { createChannel } = await import("../core/registry.ts"), channel = createChannel({ group: "curiosities", name: "Test channel", languages: ["pt-BR"], platforms: ["youtube"], style: "paper-cutout", character: "Lia, green raincoat" });
    const m = "openrouter/x/y", id = create({ channel, topic: "Test", scenes: "auto", languages: ["pt-BR", "en-US"], platforms: ["youtube", "tiktok"], approve: ["script", "preview"], limit_usd: 0.2, providers: { script: m, scenes: m, translation: m, review: "openrouter/x/z", voice: "openrouter/x/y#ana", image: m, video: "openrouter/x/v" } });
    const say = (x: string) => console.log(`  ${x}`), step = async () => { const v = await getVideo(id); return `${v.step}:${v.status}`; };
    await advance(id, say); assert.equal(await step(), "script:waiting");
    approve(id); await assert.rejects(advance(id, say), /is left in the limit/);
    limit(id, 2);
    // The first poll of the video fails after the job is paid for: resuming must not pay again.
    await assert.rejects(advance(id, say), /500/);
    await advance(id, say); assert.equal(await step(), "preview:waiting");
    assert.equal(calls["/videos"], 2, "one paid job per format"); assert.equal(calls["/images"], 2);
    const seriousOnes = (JSON.parse(fs.readFileSync(path.join((await getVideo(id)).folder, "check.json"), "utf8")) as { serious: boolean }[]).filter((a) => a.serious);
    assert.deepEqual(seriousOnes, [], "the factory's own composition passes the check");
    assert.equal(drawn, 1, "the character is drawn once"); assert.ok(copied >= 1, "the scene receives the drawing");
    approve(id); await advance(id, say); const v = await getVideo(id);
    assert.equal(v.status, "ready"); assert.equal((v.scores[0] as { score: number }).score, 80);
    assert.ok(Math.abs(v.spent_usd - (0.01 * calls["/chat/completions"] + 0.04 + 0.4)) < 1e-6);
    for (const d of ["youtube", "tiktok"]) for (const i of ["pt-BR", "en-US"]) assert.deepEqual(fs.readdirSync(path.join(v.folder, "publish", d, i)).sort(), ["before-publishing.txt", "captions.srt", "description.txt", "title.txt", "video.mp4"]);
    if (process.env.FACTORY_KEEP) for (const f of ["pt-BR-16x9", "en-US-9x16"]) ff("-i", path.join(v.folder, "final", `${f}.mp4`), "-vf", "fps=2,scale=320:-2,tile=5x2", "-frames:v", "1", path.join(process.env.FACTORY_KEEP, `${f}.png`));
  } finally { s.closeAllConnections(); s.close(); closeDatabase(); fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
});

test("a bar that grows from zero stays on its base", { timeout: 60_000 }, () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "factory-bar-")), root = path.resolve(import.meta.dirname, ".."), read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
  try {
    const page = path.join(folder, "index.html"), bar = (i: number) => `<rect class="b${i}" x="${i * 100}" y="70" width="60" height="400"/>`;
    fs.writeFileSync(page, `<div id="stage-s"><svg width="600" height="500">${[0, 1, 2].map(bar).join("")}</svg></div><script>${read("node_modules/gsap/dist/gsap.min.js")}</script><script>const w = []; console.warn = (...a) => w.push(a.join(" ")); window.DATA = { W: 1920, H: 1080, scenes: { s: { texts: {}, lines: [{ start: 0, end: 2 }], base: 2, real: 2 } } };</script><script>${read("composition/stage.js")}</script><script>
      const up = { scaleY: 1, transformOrigin: "50% 100%", duration: .5 }, plain = { v: 0 };
      FactoryStage("s").scene((tl, api) => { tl.fromTo(api.q(".b0"), { scaleY: 0 }, { ...up }, .5).from(api.q(".b1"), { scaleY: 0, transformOrigin: "50% 100%", duration: .5 }, .5).to(plain, { v: 1, duration: 1 }, 0); const other = gsap.timeline(); other.fromTo(api.q(".b2"), { scaleY: 0 }, { ...up }, 0); tl.add(other, .5); });
      const t = window.__timelines["scene-s"]; for (const x of [0, .7, 0, 1.9]) t.seek(x);
      const edge = document.querySelector("svg").getBoundingClientRect().top;
      document.title = JSON.stringify([w.length, ...[...document.querySelectorAll("rect")].map((b) => Math.round(b.getBoundingClientRect().bottom - edge))]);</script>`);
    const html = execFileSync(findChrome()!, ["--headless", "--disable-gpu", `--user-data-dir=${path.join(folder, "profile")}`, "--dump-dom", `file:///${page.replaceAll("\\", "/").replace(/^\//, "")}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    assert.deepEqual(JSON.parse(html.match(/<title>(.*?)<\/title>/)![1]), [0, 470, 470, 470]);
  } finally { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
});
