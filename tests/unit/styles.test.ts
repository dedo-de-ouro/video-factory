import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-styles-"));
process.env.FACTORY_DATA = data;
const { providers } = await import("../../providers/index.ts"), { archiveStyle, baseAddress, createStyle, describeStyle, exampleFile, favoriteStyle, listStyles, readStyle, suggestStyle, updateStyle } = await import("../../core/styles.ts");
const { createChannel, getChannel, listGroups } = await import("../../core/registry.ts"), { prepareRequest } = await import("../../core/request.ts"), { readCharacter } = await import("../../core/kit.ts"), { closeDatabase, run } = await import("../../core/database.ts");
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
