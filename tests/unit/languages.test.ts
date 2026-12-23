import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { interfaceLanguages } from "../../api/server.ts";
import { screenTexts } from "../screen-texts.ts";
const root = path.resolve(import.meta.dirname, "../.."), app = fs.readFileSync(path.join(root, "web/app.js"), "utf8"), texts = screenTexts(app);
const languages = Object.entries(interfaceLanguages()) as [string, { name: string; texts: Record<string, string>; messages: Record<string, string> }][];
const places = (x: string) => (x.match(/\{\d\}/g) ?? []).sort().join();

test("languages: every screen text is translated, with nothing left over", () => {
  assert.ok(texts.length > 300); assert.ok(languages.length >= 5);
  for (const [code, l] of languages) {
    assert.ok(l.name, `${code} needs a name`); assert.doesNotThrow(() => new Intl.DisplayNames(code, { type: "language" }));
    assert.deepEqual(texts.filter((x) => !l.texts[x]), [], `missing in ${code}.json`);
    assert.deepEqual(Object.keys(l.texts).filter((x) => !texts.includes(x)), [], `no longer used in ${code}.json`);
    for (const [from, to] of [...Object.entries(l.texts), ...Object.entries(l.messages)]) assert.equal(places(to), places(from), `${code}: "${from}"`);
  }
});
test("languages: the messages exist in the factory, in every language", () => {
  const read = (folder: string): string => fs.readdirSync(path.join(root, folder)).filter((f) => f.endsWith(".ts")).map((f) => fs.readFileSync(path.join(root, folder, f), "utf8")).join("\n");
  const code = ["core", "api", "learning", "platforms", "providers"].map(read).join("\n").replaceAll("''", "'"), first = Object.keys(languages[0][1].messages);
  for (const [name, l] of languages) assert.deepEqual(Object.keys(l.messages), first, name);
  for (const m of first) for (const piece of m.replace(/\.\.\.$/, "").replaceAll("\n", "\\n").split(/\{\d\}/).filter((x) => /\w{3}/.test(x))) assert.ok(code.includes(piece), `"${piece}" isn't in the code any more`);
});
