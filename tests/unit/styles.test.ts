import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-styles-"));
process.env.FACTORY_DATA = data;
const { providers } = await import("../../providers/index.ts"), { archiveStyle, baseAddress, createStyle, describeStyle, exampleFile, favoriteStyle, listStyles, readStyle, suggestStyle, updateStyle } = await import("../../core/styles.ts");
const { plainTexts } = await import("../../core/script.ts"), { createChannel, getChannel, listGroups } = await import("../../core/registry.ts"), { prepareRequest } = await import("../../core/request.ts"), { readCharacter } = await import("../../core/kit.ts"), { closeDatabase, run } = await import("../../core/database.ts");
after(() => { closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); });
const good = { name: "My pencil anime", visual: "pencil lines", guide: "Line: thin.\nLight: warm.", colors: [] as string[] };
let replies: unknown[] = [], asked: string[] = [];
providers.text["claude-code"] = { isPaid: () => false, ready: () => null, generate: async ({ message }) => { asked.push(message); return { text: JSON.stringify(replies.shift()), usd: 0 }; } };

test("styles: the included ones are valid, and archived ones don't come back", () => {
  const l = listStyles(); assert.equal(l.length, 22);
  for (const { id, name, visual, guide, colors, credit } of l) { assert.ok(exampleFile(id), `${id} needs a picture`); assert.ok([0, 5].includes(colors.length), id); const s = readStyle({ name, visual, guide, colors, credit }); assert.equal(s.guide, guide); }
  archiveStyle("infographic", true); assert.equal(listStyles().filter((s) => !s.archived).length, 21); archiveStyle("infographic", false);
});
test("styles: favorites come first, and editing one keeps it", () => {
  const first = () => listStyles().slice(0, 3).map((s) => [s.id, s.favorite]), usual = first();
  favoriteStyle("whiteboard", true); favoriteStyle("paper-cutout", true); favoriteStyle("whiteboard", true);
  assert.deepEqual(first(), [["paper-cutout", true], ["whiteboard", true], [usual[0][0], false]]);
  const { name, visual, guide, colors, credit } = listStyles()[1]; updateStyle("whiteboard", { name, visual, guide, colors, credit }); assert.equal(listStyles()[1].favorite, true);
  assert.throws(() => favoriteStyle("nope", true), /doesn't exist/);
  favoriteStyle("whiteboard", false); favoriteStyle("paper-cutout", false); assert.deepEqual(first(), usual);
});
test("styles: someone who already had channels gets the styles and keeps the rest", () => {
  const before = listGroups().length; run("DELETE FROM styles"); run("PRAGMA user_version=1");
  assert.equal(listStyles().length, 22); assert.equal(listGroups().length, before);
  // Whoever had the first four gets the new ones, and what they changed or archived stays.
  run("DELETE FROM styles WHERE id='isometric'"); archiveStyle("bold-ink", true); run("PRAGMA user_version=2");
  assert.equal(listStyles().length, 22); assert.equal(listStyles().find((s) => s.id === "bold-ink")!.archived, true); archiveStyle("bold-ink", false);
});
test("styles: an included guide is updated only when nobody edited it", async () => {
  const { execSync } = await import("node:child_process"), set = (id: string, guide: string) => run("UPDATE styles SET data=json_set(data,'$.guide',?) WHERE id=?", guide, id), guide = (id: string) => listStyles().find((s) => s.id === id)!.guide;
  let first = ""; try { first = (JSON.parse(execSync("git show c81bfb8:templates/styles/whiteboard.json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })) as { guide: string }).guide; } catch { return; } // A copy without the history can't check it.
  const now = guide("whiteboard"); set("whiteboard", first); set("isometric", "My own guide."); run("PRAGMA user_version=5");
  assert.equal(guide("whiteboard"), now); assert.notEqual(first, now); assert.equal(guide("isometric"), "My own guide.");
});
test("styles: every included guide fills a tall frame and changes the framing", () => {
  for (const s of listStyles().filter((x) => x.id !== "isometric" && fs.existsSync(path.join("templates/styles", `${x.id}.json`)))) {
    assert.match(s.guide, /^Framing: /m, s.id);
    if (!s.handwritten && !s.globe) assert.match(s.guide, /^Portrait: /m, s.id); assert.ok(s.guide.length < 8000, s.id);
  }
});
test("styles: the video's choice beats the channel's, which beats the written look", () => {
  const id = createStyle({ ...good, colors: ["#111111", "#222222"] }), channel = createChannel({ group: "science", name: "Stars", languages: ["pt-BR"], platforms: ["youtube"], visual: "written look", style: id, character: "Lia,\nyellow raincoat" });
  assert.equal(getChannel(channel).visual, "pencil lines"); assert.deepEqual(getChannel(channel).colors, ["#111111", "#222222"]); assert.equal(getChannel(channel).character, "Lia,\nyellow raincoat");
  assert.equal(prepareRequest({ channel, topic: "Stars" }).style, id); assert.equal(prepareRequest({ channel, topic: "Stars", style: "bold-ink" }).style, "bold-ink");
  assert.match(getChannel(channel, true, "bold-ink").visual, /comic/); assert.equal(getChannel(channel, true, "").visual, "written look"); assert.match(describeStyle(getChannel(channel)), /Line: thin/);
  assert.throws(() => prepareRequest({ channel, topic: "Stars", style: "nope" }), /doesn't exist/);
  archiveStyle(id, true); assert.throws(() => prepareRequest({ channel, topic: "Stars", style: id }), /archived/); assert.equal(prepareRequest({ channel, topic: "Stars" }).style, id);
  assert.throws(() => updateStyle("bold-ink", { ...good, name: "Infographic" }), /already a style/);
  assert.throws(() => createChannel({ group: "science", name: "Moons", languages: ["pt-BR"], platforms: ["youtube"], style: "nope" }), /doesn't exist/);
});
test("styles: a handwritten one writes its words in the drawing, with no captions there", async () => {
  assert.throws(() => readStyle({ ...good, handwritten: "yes" }), /true or false/); assert.equal(readStyle(good).handwritten, false);
  assert.match(describeStyle(getChannel("curiosities", true, "school-chalkboard")), /no caption box/); assert.doesNotMatch(describeStyle(getChannel("curiosities", true, "whiteboard")), /no caption box/);
  const { compose } = await import("../../composition/compose.ts"), { save, videoFolder } = await import("../../core/config.ts"), at = (...x: string[]) => path.join(videoFolder("board"), ...x);
  const scene = (id: string, origin: string) => ({ id, line: id, visual: "", origin, screen: {}, piece: "1.1" });
  save(at("script.en-US.json"), { title: "T", description: "", tags: [], sources: [], scenes: [scene("photo", "museum"), scene("board", "code")] });
  save(at("voice/en-US/timings.json"), { language: "en-US", duration: 4, scenes: [{ id: "photo", start: 0, end: 2 }, { id: "board", start: 2, end: 4 }], captions: [{ start: 0, end: 2, text: "Said over the photo" }, { start: 2, end: 4, text: "Said over the board" }] });
  for (const f of ["voice/en-US/full.wav", "scenes/photo-9x16.jpg"]) save(at(f), "x");
  save(at("scenes/board.html"), "<div class=\"a\"></div><script>Factory.scene(() => {});</script>");
  const page = async (style: string) => { const folder = await compose("board", prepareRequest({ channel: "curiosities", topic: "Boards", languages: ["en-US"], platforms: ["shorts"], style }), "en-US", "9:16"); return { html: fs.readFileSync(path.join(folder, "index.html"), "utf8"), font: fs.existsSync(path.join(folder, "assets/patrick-hand-latin-400-normal.woff2")) }; };
  const board = await page("school-chalkboard"), other = await page("whiteboard"), captions = (h: string) => [...h.matchAll(/id="caption-\d+"/g)].length;
  assert.equal(captions(board.html), 1); assert.match(board.html, /caption-0/); assert.match(board.html, /@font-face/); assert.ok(board.font);
  assert.equal(captions(other.html), 2); assert.doesNotMatch(other.html, /@font-face/); assert.ok(!other.font);
});
test("styles: the marks of the key words never show up outside a handwritten style", () => {
  assert.deepEqual(plainTexts({ t1: "Water left *rich mud*", t2: "*Only this*.", sum: "2*3*4 and 3 * 4 * 5" }), { t1: "Water left rich mud", t2: "Only this.", sum: "2*3*4 and 3 * 4 * 5" });
});
test("styles: the words of the handwritten scenes take turns, and an old drawing keeps its place", async () => {
  const channel = getChannel("curiosities", true, "school-chalkboard"); assert.match(describeStyle(channel, "above"), /words go at the top/); assert.match(describeStyle(channel), /words go in the middle/);
  const { compose } = await import("../../composition/compose.ts"), { save, videoFolder } = await import("../../core/config.ts"), at = (...x: string[]) => path.join(videoFolder("turns"), ...x), html = "<div></div><script>Factory.scene(() => {});</script>";
  save(at("script.en-US.json"), { title: "T", description: "", tags: [], sources: [], scenes: ["old", "one", "two"].map((id) => ({ id, line: id, visual: "", origin: "code", screen: { t1: "*A*" } })) });
  save(at("voice/en-US/timings.json"), { language: "en-US", duration: 6, scenes: ["old", "one", "two"].map((id, i) => ({ id, start: i * 2, end: i * 2 + 2 })), captions: [] }); save(at("voice/en-US/full.wav"), "x");
  save(at("scenes/old.html"), html); save(at("scenes/one.html"), `<!-- words: above -->\n${html}`); save(at("scenes/two.html"), `<!-- words: below -->\n${html}`);
  const folder = await compose("turns", prepareRequest({ channel: "curiosities", topic: "Turns", languages: ["en-US"], platforms: ["shorts"], style: "school-chalkboard" }), "en-US", "9:16");
  const data = JSON.parse(/window\.DATA=(.*?);<\/script>/.exec(fs.readFileSync(path.join(folder, "index.html"), "utf8"))![1]) as { scenes: Record<string, { words?: string }> };
  assert.deepEqual(Object.values(data.scenes).map((x) => x.words), [undefined, "above", "below"]);
});
test("satellite: the object of the opening knows what is said over it", async () => {
  const { compose } = await import("../../composition/compose.ts"), { save, videoFolder } = await import("../../core/config.ts"), at = (...x: string[]) => path.join(videoFolder("opening"), ...x), map = { W: 1080, H: 1920, cw: 10, ch: 10, cities: [], rivers: [], onGlobe: [], borders: [], area: "", layers: [], region: { s: 1, x: 0, y: 0 }, country: { s: 1, x: 0, y: 0, cx: 0, cy: 0 }, meters8: 1, start: 1, fade: 1, globe: 1 };
  save(at("script.en-US.json"), { title: "T", description: "", tags: [], sources: [], scenes: [{ id: "place", line: "a", visual: "", origin: "satellite", screen: { country: "Iraq", place: "Sumer", hook: "To *count*" }, object: "a tablet" }] });
  save(at("voice/en-US/timings.json"), { language: "en-US", duration: 12, scenes: [{ id: "place", start: 0, end: 12 }], captions: [{ start: 0.1, end: 3, text: "It counted barley." }, { start: 4, end: 6, text: "It was here." }] }); save(at("voice/en-US/full.wav"), "x");
  save(at("scenes/place-9x16.json"), map); for (const f of ["globe.png"]) save(at(`scenes/place-9x16-${f}`), "x");
  const page = async () => { const folder = await compose("opening", prepareRequest({ channel: "curiosities", topic: "Opening", languages: ["en-US"], platforms: ["shorts"], style: "school-chalkboard" }), "en-US", "9:16"), html = fs.readFileSync(path.join(folder, "index.html"), "utf8"); return { html, folder, data: JSON.parse(/window\.DATA=(.*?);<\/script>/.exec(html)![1]) as { scenes: Record<string, { base: number; lines: { start: number; text: string }[] }> } }; };
  assert.ok(!("place-object" in (await page()).data.scenes)); // Without the drawing, the opening is the map alone.
  save(at("scenes/place-object.html"), "<!-- words: above -->\n<div></div><script>Factory.scene(() => {});</script>");
  const { html, folder, data } = await page(); assert.equal(data.scenes["place-object"].base, 4); assert.deepEqual(data.scenes["place-object"].lines, [{ start: 0.1, end: 3, text: "It counted barley." }]);
  assert.match(html, /id="scene-place-object"[^>]*data-start="0" data-duration="4"/); assert.match(html, /id="scene-place"[^>]*data-start="4" data-duration="8"/); assert.ok(fs.existsSync(path.join(folder, "compositions/place.html")));
  assert.deepEqual(data.scenes.place, { base: 8, real: 8, texts: { country: "Iraq", place: "Sumer", hook: "To *count*" }, lines: [{ start: 0, end: 2, text: "It was here." }] });
  // The hook is written in the drawing, so its caption goes away; the satellite keeps its own.
  assert.doesNotMatch(html, /It counted barley\.<\/span>/); assert.match(html, /It was here\.<\/span>/);
});
test("satellite: the camera falls into the place, and the next scene is born there", async () => {
  const { compose } = await import("../../composition/compose.ts"), { save, videoFolder } = await import("../../core/config.ts"), at = (...x: string[]) => path.join(videoFolder("dive"), ...x);
  const map = { W: 1080, H: 1920, cw: 10, ch: 10, cities: [{ key: "city", x: 50, y: -30 }], rivers: [], onGlobe: [], borders: [], area: "", layers: [], region: { s: 1, x: 10, y: 20 }, country: { s: 1, x: 0, y: 0, cx: 0, cy: 0 }, meters8: 2, start: 1, fade: 1, globe: 1 };
  const scene = (id: string, origin: string) => ({ id, line: "a", visual: "", origin, screen: {} });
  save(at("script.en-US.json"), { title: "T", description: "", tags: [], sources: [], scenes: [scene("place", "satellite"), scene("city", "code"), scene("end", "code")] });
  save(at("voice/en-US/timings.json"), { language: "en-US", duration: 12, scenes: [{ id: "place", start: 0, end: 5 }, { id: "city", start: 5, end: 7 }, { id: "end", start: 7, end: 12 }], captions: [] }); save(at("voice/en-US/full.wav"), "x");
  save(at("scenes/place-9x16.json"), map); save(at("scenes/place-9x16-globe.png"), "x"); for (const id of ["city", "end"]) save(at(`scenes/${id}.html`), "<div></div><script>Factory.scene(() => {});</script>");
  const page = async (style: string) => { const folder = await compose("dive", prepareRequest({ channel: "curiosities", topic: "Dives", languages: ["en-US"], platforms: ["shorts"], style }), "en-US", "9:16"); return fs.readFileSync(path.join(folder, "index.html"), "utf8"); }, html = await page("school-chalkboard");
  // The check doesn't measure while it falls.
  const { samplesOf } = await import("../../composition/hyperframes.ts"); assert.deepEqual(samplesOf(html, 12), ["--at", "0.5,1.5,2.5,3.5,4.5,5.5,6.5,7.5,8.5,9.5,10.5,11.5"]); assert.deepEqual(samplesOf(html, 6), ["--at", "1,3,5.5,7,9,11"]); assert.deepEqual(samplesOf("<p></p>", 9), ["--samples", "9"]);
  // It falls into the city, and stays behind the next scene for a fifth of it at most.
  assert.match(html, /FactoryDive\(tl,"#scene-place","#scene-city",5,650,920,0\.4\);/); assert.equal(html.match(/FactoryDive/g)!.length, 1);
  assert.match(html, /id="scene-place"[^>]*data-duration="5\.4" data-track-index="0"/); assert.match(html, /id="scene-city"[^>]*data-start="5" data-duration="2" data-track-index="2"/); assert.match(html, /id="scene-end"[^>]*data-duration="5" data-track-index="0"/);
});
test("scene: the placeholder of the id is filled in, and the safety check stays the same", async () => {
  const { onlyHtml } = await import("../../core/steps.ts"), scene = (x: string) => `\`\`\`html\n<div>${x}</div><script>Factory.scene(() => {});</script>\n\`\`\``;
  assert.match(onlyHtml(scene('<b id="{{ID}}-sack"></b>'), "ice"), /id="ice-sack"/); assert.throws(() => onlyHtml(scene('<b id="sack"></b>'), "ice"), /must start with ice-/); assert.throws(() => onlyHtml(scene('<b onclick="x"></b>'), "ice"), /event attribute/);
});
test("satellite: the object of the opening stays until the sentence about the place", async () => {
  const { objectTime } = await import("../../composition/satellite.ts"), { checkScript } = await import("../../core/script.ts");
  const lines = [{ start: 0, text: "It wasn't born to tell stories." }, { start: 3.4, text: "It was born to count barley." }, { start: 5.8, text: "It was here," }, { start: 7.7, text: "between two rivers." }, { start: 9.5, text: "Uruk grew." }];
  assert.equal(objectTime(lines, 14.4), 5.8); assert.equal(objectTime(lines.slice(0, 1), 10), 3.5); assert.equal(objectTime([], 20), 4);
  const script = (object?: unknown) => ({ title: "T", description: "d", tags: [], sources: [], scenes: [{ id: "place", line: "a", visual: "v", origin: "satellite", screen: { country: "Iraq", place: "Sumer" }, place: { countries: ["IRQ"], region: [[44, 32], [47, 31], [45, 30]], rivers: [], cities: [] }, ...(object === undefined ? {} : { object }) }] });
  assert.equal(checkScript(script(" a tablet "), ["satellite"]).scenes[0].object, "a tablet"); assert.ok(!("object" in checkScript(script(), ["satellite"]).scenes[0]));
  assert.throws(() => checkScript(script(""), ["satellite"]), /object/); assert.throws(() => checkScript(script(3), ["satellite"]), /object/);
  // A translation keeps the object of the original.
  assert.equal(checkScript(script(), ["satellite"], checkScript(script("a tablet"), ["satellite"])).scenes[0].object, "a tablet");
});
test("styles: only opens style texts on GitHub", () => {
  assert.equal(baseAddress("a warm look"), null); assert.equal(baseAddress("file:///c:/x.md"), null);
  assert.equal(baseAddress("https://github.com/a/b/tree/main/styles/x"), "https://raw.githubusercontent.com/a/b/main/styles/x/STYLE.md");
  assert.equal(baseAddress("https://github.com/a/b/blob/main/x.md?plain=1"), "https://raw.githubusercontent.com/a/b/main/x.md");
  for (const u of ["http://127.0.0.1:4600/api/options", "https://github.com.evil.test/a/b/tree/main/x", "http://github.com/a/b/tree/main/x", "https://github.com:8443/a/b/tree/main/x", "https://github.com/a/b", "https://raw.githubusercontent.com/a/b/main/x.js"]) assert.throws(() => baseAddress(u), /GitHub/, u);
  assert.equal(exampleFile("../../secret"), null);
});
test("styles: a pasted text is a base, a short one is an idea, and nothing is saved", async () => {
  const n = listStyles().length; replies = [{ ...good, name: "Bold ink" }, { ...good, name: "Another" }]; asked = [];
  assert.equal((await suggestStyle("anime with soft colors")).name, "Another"); assert.match(asked[0], /idea for a style/); assert.match(asked[1], /already a style/);
  replies = [{ ...good, name: "Third" }]; asked = []; await suggestStyle("Lines are thin. ".repeat(40)); assert.match(asked[0], /<base>/); assert.equal(listStyles().length, n);
});
test("character: the drawing has its parts and no ids", () => {
  const part = (c: string) => `<g class="${c}"><rect width="1" height="1"/></g>`, body = ["head", "torso", "arm-left", "arm-right", "leg-left", "leg-right"].map(part).join("");
  assert.match(readCharacter(`Here:\n<svg viewBox="0 0 400 800">${body}</svg>`), /arm-left/);
  assert.throws(() => readCharacter(`<svg>${part("head")}</svg>`), /torso/); assert.throws(() => readCharacter(`<svg>${body.replace("<rect", '<rect id="a"')}</svg>`), /ids/);
  assert.throws(() => readCharacter(`<svg>${body}<script>1</script></svg>`), /isn't allowed/);
});
