import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-suggest-"));
process.env.FACTORY_DATA = data;
const { providers } = await import("../../providers/index.ts"), { suggest } = await import("../../core/suggest.ts"), { listGroups } = await import("../../core/registry.ts"), { closeDatabase } = await import("../../core/database.ts");
after(() => { closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); });
const good = { name: "Solo Kitchen", tone: "warm", visual: "flat pans", colors: ["#111111", "#222222", "#333333", "#444444", "#555555"], rules: ["One pan only"], alwaysApprove: [], channels: ["Pan for One"] };
let replies: unknown[] = [], asked: string[] = [];
const use = (...r: unknown[]) => { replies = r; asked = []; };
providers.text["claude-code"] = { isPaid: () => false, ready: () => null, generate: async ({ message }) => { asked.push(message); return { text: JSON.stringify(replies.shift()), usd: 0 }; } };

test("assistant: a wrong reply goes back once, and nothing is saved", async () => {
  use({ ...good, colors: ["red"] }, good); const before = JSON.stringify(listGroups());
  assert.deepEqual((await suggest("recipes for one") as typeof good).channels, ["Pan for One"]);
  assert.match(asked[1], /Colors/); assert.equal(JSON.stringify(listGroups()), before);
  use({ ...good, name: "Kids" }, { ...good, channels: ["Curiosities"] }); await assert.rejects(suggest("recipes for one"), /valid reply/);
});
test("assistant: suggests a channel that follows its group", async () => {
  use({ name: "Desserts", tone: "", visual: "", rules: ["Under a minute"], strange: 1 });
  assert.deepEqual(await suggest("only desserts", "curiosities"), { name: "Desserts", tone: "", visual: "", rules: ["Under a minute"] });
  await assert.rejects(suggest("only desserts", "nope"), /doesn't exist/); await assert.rejects(suggest("x"), /Describe/);
});
