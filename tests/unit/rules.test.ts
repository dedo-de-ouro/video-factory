import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-test-"));
process.env.FACTORY_DATA = data;
delete process.env.ANTHROPIC_API_KEY;
const { prepareRequest, formatsOf } = await import("../../core/request.ts");
const { checkScript } = await import("../../core/script.ts");
const { split, makeCaptions, srt } = await import("../../core/voice.ts");
const { parseScene } = await import("../../composition/scene.ts");
const { readFindings } = await import("../../composition/hyperframes.ts");
const { acceptedDuration, pricePerSecond } = await import("../../providers/openrouter.ts");
const { weightedAverage, WEIGHTS, REAL_WEIGHTS, result } = await import("../../learning/score.ts");
const { checkEvidence, approvedLessons, decideLesson } = await import("../../learning/lessons.ts");
const { create, redo, approve, limit, listVideos } = await import("../../core/factory.ts");
const { authorize, instructions, recordCost } = await import("../../core/ai.ts");
const { createApi } = await import("../../api/server.ts");
const { archive, createChannel, createGroup, getChannel, listGroups, updateChannel, updateGroup } = await import("../../core/registry.ts");
const { run, closeDatabase } = await import("../../core/database.ts");
after(() => { closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); });
const base = { channel: "curiosities", topic: "Topic test" };

test("request: fills in defaults and reports errors together", () => {
  const p = prepareRequest({ ...base, platforms: ["youtube", "tiktok", "instagram"] });
  assert.deepEqual(formatsOf(p), ["16:9", "9:16"]);
  assert.equal(p.limit_usd, 0);
  assert.throws(() => prepareRequest({ ...base, languages: ["xx"], duration: "9", strange: 1 }), (e: Error) => /xx/.test(e.message) && /duration/.test(e.message) && /strange/.test(e.message));
  assert.throws(() => prepareRequest({ ...base, channel: "../x" }), /doesn't exist/);
  assert.throws(() => prepareRequest({ ...base, music: "../.env" }), /music/);
  assert.throws(() => prepareRequest({ ...base, providers: { voice: "claude-code" } }), /doesn't support voice/);
});
test("request: the kids channel always goes through a person", () => assert.deepEqual(prepareRequest({ ...base, channel: "kids", approve: [] }).approve, ["script", "publishing"]));

const scene = { id: "hook", line: "Hello, world.", visual: "x", origin: "code", screen: { a: "A" } };
const rot = { title: "T", description: "D", tags: [], scenes: [scene], sources: [] };
test("script: rejects a dangerous id, a repeated id and a translation that changes the structure", () => {
  const ok = checkScript(rot, ["code"]);
  assert.throws(() => checkScript({ ...rot, scenes: [{ ...scene, id: "../a" }] }, ["code"]), /id/);
  assert.throws(() => checkScript({ ...rot, scenes: [scene, scene] }, ["code"]), /same id/);
  assert.throws(() => checkScript({ ...rot, scenes: [{ ...scene, screen: { b: "B" } }] }, ["code"], ok), /keep/);
});
test("captions: cover the whole line, with or without timings", () => {
  const line = "A sentence with a lot of words in a row to split into smaller parts. Another, very short!";
  assert.equal(split(line).join(" "), line);
  const l = makeCaptions(line, 6);
  assert.equal(l[0].start, 0); assert.ok(Math.abs(l.at(-1)!.end - 6) < 1e-9);
  const p = line.split(" ").map((text, i) => ({ text, start: i, end: i + 0.5 }));
  assert.equal(makeCaptions(line, 20, p).at(-1)!.end, p.at(-1)!.end);
  assert.match(srt([{ start: 59.9996, end: 3661.5, text: "x" }]), /00:01:00,000 --> 01:01:01,500/);
});
test("scene: accepts the one in the manual and blocks network, clock and page escape", () => {
  const manual = fs.readFileSync("skills/scene/SKILL.md", "utf8").match(/```html\n[\s\S]*?```/)![0];
  assert.match(parseScene(manual, "hook").script, /^Factory\.scene/);
  const com = (js: string, html = "") => `${html}<script>Factory.scene((tl, api) => { ${js} });</script>`;
  for (const js of ["fetch('x')", "setTimeout(f, 1)", "tl.to(a, { repeat: -1 })", "window.top", "Math.random()", "(()=>{}).constructor('x')()"]) assert.throws(() => parseScene(com(js), "a"), /can't/, js);
  for (const h of ["<img src=x>", "<iframe></iframe>", "<div onclick=1>", "<a href='https://x'>", "<style>a{background:url(https://x)}</style>"]) assert.throws(() => parseScene(com("", h), "a"), /can't/, h);
  assert.throws(() => parseScene(com("", "<i id='x'></i>"), "a"), /start with a-/);
  assert.throws(() => parseScene(com("let = ;"), "a"), /error in the script/);
  assert.doesNotThrow(() => parseScene(com("tl.to(api.q('.a'), { x: 1 })", "<svg><linearGradient id='a-g'></linearGradient><rect class='window' fill='url(#a-g)'/></svg>"), "a"));
});
test("costs: duration, price and limit", () => {
  assert.equal(acceptedDuration([8, 4, 6], 5), 6); assert.equal(acceptedDuration([4], 9), 4); assert.equal(acceptedDuration(null, 5.2), 6);
  assert.equal(pricePerSecond({ duration_seconds_without_audio_720p: "0.03" }), 0.03); assert.equal(pricePerSecond({ tokens: "1" }), null);
  const p = prepareRequest({ ...base, limit_usd: 1 }), id = create(p);
  authorize(id, p, 0.9, "x"); recordCost(id, "scenes", "x", 0.5);
  assert.throws(() => authorize(id, p, 0.6, "x"), /US\$ 0.50 is left/);
  assert.throws(() => authorize(id, { ...p, limit_usd: 0 }, null, "x"), /is left/);
});
test("score: weights add up to 100 and missing data doesn't become zero", () => {
  for (const p of [WEIGHTS, REAL_WEIGHTS]) assert.equal(Object.values(p).reduce((a, b) => a + b), 100);
  assert.equal(weightedAverage({ retention: 80 }, REAL_WEIGHTS), 80); assert.equal(weightedAverage({}, REAL_WEIGHTS), null);
});
test("real score: only appears with 5 comparable videos", () => {
  const n = [1, 2, 3, 4, 5, 6].map((i) => result(create({ ...base, channel: "football" }), "youtube", "pt-BR", "7d", { retention: i * 10 }));
  assert.equal(n[4].score, null); assert.deepEqual(n[5], { score: 100, compared: 5 });
});
test("lessons: a single case doesn't change a rule; approved goes into the skill and undone comes out", () => {
  const c = new Set(["c1", "c2"]), v = new Set(["v1", "v2", "v3", "v4", "v5"]);
  assert.equal(checkEvidence(["c1", "c1"], c, v), false); assert.equal(checkEvidence(["c1", "c2"], c, v), true);
  assert.equal(checkEvidence(["v1", "v2", "v3", "v4"], c, v), false); assert.equal(checkEvidence(["c1", "c2", "invented"], c, v), false);
  const id = Number(run("INSERT INTO lessons (channel, skill, text, evidence, state, timestamp) VALUES ('curiosities','script','Start with the math','[]','proposed','x')").lastInsertRowid);
  assert.deepEqual(approvedLessons("script", "curiosities"), []);
  decideLesson(id, "approved"); assert.match(instructions("script", "curiosities"), /Start with the math/); assert.doesNotMatch(instructions("script", "history"), /Start with the math/);
  decideLesson(id, "undone"); assert.deepEqual(approvedLessons("script", "curiosities"), []);
});
test("actions: doesn't approve or redo what doesn't exist", () => {
  const id = create(base);
  assert.throws(() => approve(id), /waiting/); assert.throws(() => redo(id, "voice"), /hasn't been done/); assert.throws(() => redo(id, "nothing"), /doesn't exist/);
  assert.ok(listVideos().some((v) => v.id === id));
});
test("API: only answers this computer and doesn't serve files from outside", async () => {
  const s = createApi(); await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const u = `http://127.0.0.1:${(s.address() as { port: number }).port}/api`, id = create(base);
  try {
    assert.equal((await fetch(`${u}/options`)).status, 200);
    assert.equal((await fetch(`${u}/videos`, { headers: { Origin: "https://site.com" } })).status, 403);
    assert.equal((await fetch(`${u}/videos`, { method: "POST", body: "{}" })).status, 415);
    const bad = await fetch(`${u}/videos`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"channel":"nothing"}' });
    assert.equal(bad.status, 400); assert.match(((await bad.json()) as { error: string }).error, /nothing/);
    const post = (route: string, body: object) => fetch(`${u}/${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await post("groups", { name: "Technology", tone: "a", visual: "b", channels: [{ name: "Bits", languages: ["pt-BR"], platforms: ["youtube"] }] })).status, 201);
    assert.equal((await post("channels/bits/archive", { archived: "yes" })).status, 400); assert.equal((await post("channels/bits/archive", { archived: true })).status, 200);
    const page = await fetch(u.replace("/api", "/")); assert.equal(page.status, 200); assert.match(page.headers.get("content-security-policy")!, /default-src 'self'/);
    assert.equal((await fetch(u.replace("/api", "/constructor"))).status, 404);
    assert.equal((await fetch(`${u}/videos/${id}`)).status, 200);
    assert.equal((await fetch(`${u}/videos/${id}/files/..%2f..%2ffactory.db`)).status, 404);
    assert.equal((await fetch(`${u}/videos/${id}/files/..%2f..%2f..%2fpackage.json`)).status, 404);
  } finally { s.closeAllConnections(); await new Promise((r) => s.close(r)); }
});
test("check: finds the right scene and treats text outside the margin as a problem", () => {
  const f = (code: string, extra: object, severity = "warning") => ({ code, severity, message: "m", ...extra });
  const r = readFindings({ layout: { findings: [f("outside_safe_zone", { sourceFile: "compositions/c1.html" }), f("outside_safe_zone", { selector: "#caption-0" }), f("content_overlap", { selector: "#stage-c10 .a" }, "error"), f("x", {}, "info")] } }, ["c1", "c10"]);
  assert.deepEqual(r.map((a) => [a.scene, a.serious]), [["c1", true], [null, true], ["c10", true]]);
});
const group = { name: "Café", tone: "warm", visual: "watercolor", colors: ["#FFC93C"], rules: ["List allergens"], alwaysApprove: ["publishing"] };
const newChannel = { name: "Quick recipes", languages: ["en-US"], platforms: ["tiktok"] };
test("registry: templates go in once and the channel inherits from the group", () => {
  assert.equal(listGroups().filter((g) => g.name === "Football").length, 1);
  const g = createGroup({ ...group, channels: [newChannel, { ...newChannel, name: "Sweets", tone: "fun", rules: ["No alcohol"] }] });
  assert.equal(g, "cafe");
  const p = prepareRequest({ channel: "quick-recipes", topic: "Cheese bread", approve: [] });
  assert.deepEqual([p.languages, p.platforms, p.approve], [["en-US"], ["tiktok"], ["publishing"]]);
  const d = getChannel("sweets"); assert.deepEqual([d.tone, d.visual, d.rules], ["fun", "watercolor", ["List allergens", "No alcohol"]]);
  updateGroup(g, { ...group, tone: "formal" }); assert.equal(getChannel("quick-recipes").tone, "formal"); assert.equal(getChannel("sweets").tone, "fun");
  updateChannel("sweets", { ...newChannel, name: "Sweets", group: "football" }); assert.equal(getChannel("sweets").group, "Football");
});
test("registry: an error doesn't leave half a group and a repeated name is refused", () => {
  const n = listGroups().length;
  assert.throws(() => createGroup({ ...group, name: "Half", channels: [{ ...newChannel, name: "Ok" }, { ...newChannel, name: "" }] }), /channel name/);
  assert.equal(listGroups().length, n);
  assert.throws(() => createGroup({ ...group, name: "CAFÉ" }), /already/);
  assert.throws(() => createGroup({ ...group, name: "X", colors: ["red"], extra: 1 }), (e: Error) => /Colors/.test(e.message) && /extra/.test(e.message));
  assert.throws(() => createChannel({ ...newChannel, name: "Z", group: "nothing" }), /doesn't exist/);
  assert.throws(() => createChannel({ ...newChannel, name: "Z", group: "cafe", platforms: ["constructor"] }), /Platforms/);
});
test("registry: archiving hides from new requests but doesn't break an existing video", () => {
  const id = create({ channel: "quick-recipes", topic: "Cheese bread" });
  archive("groups", "cafe", true);
  assert.throws(() => prepareRequest({ channel: "quick-recipes", topic: "Other" }), /archived/);
  assert.doesNotThrow(() => limit(id, 3)); assert.equal(getChannel("quick-recipes", true).group, "Café");
  archive("groups", "cafe", false); assert.doesNotThrow(() => prepareRequest({ channel: "quick-recipes", topic: "Other" }));
});
test("tracking: only approves the step the person saw and says if work is in progress", async () => {
  const id = create(base), wait = (step: string) => run("UPDATE steps SET state='waiting' WHERE video=? AND step=?", id, step);
  wait("script");
  const v = listVideos().find((x) => x.id === id)!; assert.deepEqual([v.topic, v.channel, v.active, v.status], ["Topic test", "Curiosities", false, "waiting"]);
  assert.throws(() => approve(id, "preview"), /moved to another step/);
  assert.equal(approve(id, "script"), "script");
  // A process that already died doesn't count as work; a live one in another window does, and blocks the actions.
  run("UPDATE videos SET pid=? WHERE id=?", 999_999_999, id); assert.equal(listVideos().find((x) => x.id === id)!.active, false);
  run("UPDATE videos SET pid=? WHERE id=?", process.ppid, id); assert.equal(listVideos().find((x) => x.id === id)!.active, true);
  assert.throws(() => redo(id, "script", "x"), /Wait/);
});
test("costs: a free model passes at zero, but its paid web search doesn't", async () => {
  const { ask } = await import("../../core/ai.ts"), { providers } = await import("../../providers/index.ts"), real = providers.text.openrouter; let calls = 0;
  providers.text.openrouter = { ...real, generate: async () => { calls++; return { text: "ok", usd: 0 }; } };
  try {
    const free = "openrouter/a/b:free", p = prepareRequest({ ...base, limit_usd: 0, providers: { script: free, translation: free } }), id = create(p), o = { video: id, request: p, step: "script", skill: "script", message: "x" } as const;
    await assert.rejects(ask({ ...o, role: "script", search: true }), /Web search by .* is left in the limit/); assert.equal(calls, 0);
    assert.equal(await ask({ ...o, role: "translation" }), "ok");
    assert.equal(await ask({ ...o, role: "script", search: true, request: { ...p, limit_usd: 1 } }), "ok");
  } finally { providers.text.openrouter = real; }
});
