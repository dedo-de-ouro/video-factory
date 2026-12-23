import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { replaceFile } from "../../composition/hyperframes.ts";

test("video: a new version takes the place of one that is playing", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "factory-replace-")), old = path.join(folder, "a.mp4"), fresh = path.join(folder, "new-a.mp4");
  fs.writeFileSync(old, "old".repeat(100_000)); fs.writeFileSync(fresh, "new");
  const playing = fs.createReadStream(old, { highWaterMark: 10 });
  await new Promise((ok) => playing.once("readable", ok));
  try { replaceFile(fresh, old); assert.equal(fs.readFileSync(old, "utf8"), "new"); assert.equal(fs.existsSync(fresh), false); }
  finally { const closed = new Promise((ok) => playing.once("close", ok)); playing.destroy(); await closed; fs.rmSync(folder, { recursive: true, force: true }); }
});
