import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-kit-"));
process.env.FACTORY_DATA = data;
const { providers } = await import("../../providers/index.ts"), { getKit, makeKit, markStep, readSvg, readTexts } = await import("../../core/kit.ts"), { closeDatabase } = await import("../../core/database.ts");
after(() => { closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); });
const good = { names: ["A", "B", "C"], handles: ["@Solo.kitchen", "solo_k", "kitchen1", "one.pan", "pan_"], bios: { youtube: "y", tiktok: "t", instagram: "i" }, ideas: ["1", "2", "3", "4", "5"] };
const svg = '<svg viewBox="0 0 1 1" onload="x"><rect width="1"/><circle r="1"/><g><path d="M0 0"/></g></svg>'.replace(' onload="x"', "");

test("kit: texts fit the three platforms", () => {
  assert.equal(readTexts(JSON.stringify(good)).handles[0], "solo.kitchen");
  assert.throws(() => readTexts(JSON.stringify({ ...good, bios: { ...good.bios, tiktok: "x".repeat(81) } })), /tiktok must have 1 to 80.*81/);
  for (const h of ["ends.", "a..b", "ação", "1abc", "ab cd"]) assert.throws(() => readTexts(JSON.stringify({ ...good, handles: [h, "bbb", "ccc", "ddd", "eee"] })), /handles/, h);
});
test("kit: a drawing only has shapes", () => {
  assert.match(readSvg(svg, 800, 800, false), /^<svg xmlns="[^"]+" xmlns:xlink="[^"]+" viewBox="0 0 800 800" width="800"/);
  const inside = (x: string) => svg.replace("<g>", `${x}<g>`);
  for (const x of ["<script>1</script>", '<image href="https://x"/>', '<use href="https://x"/>', '<rect onclick="x"/>', '<rect fill="url(https://x)"/>', "<style>a{}</style>", "<foreignObject/>", "<!-- x -->", "<text>a</text>", "a & b", "<g>", '<rect a="<script>"/>']) assert.throws(() => readSvg(inside(x), 1, 1, false), Error, x);
  assert.ok(readSvg(inside('<rect fill="url(#a)"/><text>a &amp; b</text>'), 1, 1, true));
});
test("kit: is made once, saved, and keeps the steps already done", async () => {
  let calls = 0, paid = false;
  providers.text["claude-code"] = { isPaid: () => paid, ready: () => null, generate: async ({ message }) => { calls++; return { text: message.includes("Draw the picture") ? svg + svg : JSON.stringify(good), usd: 0 }; } };
  providers.text.codex = { ...providers.text["claude-code"], ready: () => "missing" };
  assert.equal(getKit("curiosities").kit, null); assert.throws(() => markStep("curiosities", "pt-BR", "tiktok", "bio", true), /kit first/);
  await Promise.all([makeKit("curiosities", "pt-BR"), makeKit("curiosities", "pt-BR")]); assert.equal(calls, 2);
  markStep("curiosities", "pt-BR", "tiktok", "bio", true); markStep("curiosities", "pt-BR", "tiktok", "photo", true); markStep("curiosities", "pt-BR", "tiktok", "photo", false);
  await makeKit("curiosities", "pt-BR"); assert.deepEqual(getKit("curiosities").kit!.done, ["tiktok/bio"]);
  assert.throws(() => makeKit("curiosities", "../x"), /doesn't exist/); assert.throws(() => makeKit("../x", "pt-BR"), /doesn't exist/);
  paid = true; await assert.rejects(makeKit("curiosities", "pt-BR"), /without a paid API key/);
});
