import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
const css = fs.readFileSync(new URL("../../web/themes.css", import.meta.url), "utf8"), app = fs.readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
const light = (h: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const values = (block: string, side: number) => Object.fromEntries([...block.matchAll(/--([\w-]+): light-dark\((#\w{6}), (#\w{6})\)/g)].map((m) => [m[1], m[side]]));
const blocks = [...css.matchAll(/^(?::root|(?::root, )?\[data-theme="(\w+)"\]) \{([^}]*)\}/gm)].map((m) => ({ name: m[1] ?? "shared", body: m[2] })), base = blocks.filter((b) => b.name === "shared").map((b) => b.body).join("");

test("themes: every text can be read, in light and dark", () => {
  const names = new Set(blocks.map((b) => b.name).filter((n) => n !== "shared")); assert.equal(names.size, 10);
  assert.deepEqual(JSON.parse(/THEMES_NOW = (\[.*?\])/.exec(fs.readFileSync(new URL("../../web/theme.js", import.meta.url), "utf8"))![1]), [...names]);
  for (const name of names) for (const side of [2, 3]) {
    const c = values(base + (blocks.find((b) => b.name === name)?.body ?? ""), side);
    for (const [front, back, min] of [["text", "bg", 4.5], ["text", "card", 4.5], ["muted", "bg", 4.5], ["muted", "card", 4.5], ["accent", "bg", 4.5], ["accent", "card", 4.5], ["accent-text", "accent-bg", 4.5], ["on-action", "action", 4.5], ["on-action", "action-2", 4.5], ...["glow-1", "glow-2"].flatMap((g) => [["text", g, 4.5], ["muted", g, 4.5], ["accent", g, 4.5], ["error", g, 4.5], ["border", g, 3]] as const), ["error", "bg", 4.5], ["error", "card", 4.5], ["good", "good-bg", 4.5], ["border", "card", 3], ["border", "bg", 3]] as const)
      assert.ok(contrast(c[front], c[back]) >= min, `${name} ${side === 2 ? "light" : "dark"}: ${front} on ${back} is ${contrast(c[front], c[back]).toFixed(2)}`);
    assert.match(app, new RegExp(`\\b${name}: (T\`|")`));
  }
});
