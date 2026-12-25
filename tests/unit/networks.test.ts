// The accounts network by network and their pictures, against a simulated YouTube and Buffer: nothing leaves this computer.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-networks-"));
Object.assign(process.env, { BUFFER_API_KEY: "key-secret", FACTORY_DATA: data, YOUTUBE_CLIENT_ID: "id-test", YOUTUBE_CLIENT_SECRET: "secret-test" });
const PNG = Buffer.concat([Buffer.from([0x89]), Buffer.from("PNG\r\n\x1a\n rest", "latin1")]), JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
const seen: string[] = []; let base = "", page = false;
const fake = http.createServer(async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
  const json = (j: unknown) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(j)); }, url = req.url!; seen.push(url);
  if (url === "/token") return json({ access_token: "access-secret", expires_in: 3600 });
  if (url.startsWith("/youtube/v3/channels")) return json({ items: [{ snippet: { title: "My Channel", thumbnails: { default: { url: `${base}/small.jpg` }, medium: { url: `${base}/yt.jpg` } } } }] });
  if (url === "/yt.jpg") { res.writeHead(200, { "Content-Type": "image/jpeg" }); return void res.end(JPG); }
  if (url === "/t1.png") { res.writeHead(200, { "Content-Type": "image/png" }); return void res.end(page ? "<html>no</html>" : PNG); }
  const q = (JSON.parse(Buffer.concat(chunks).toString()) as { query: string }).query;
  if (q.includes("organizations")) return json({ data: { account: { organizations: [{ id: "o", limits: { scheduledPosts: 10 } }] } } });
  json({ data: { channels: [{ id: "t1", service: "tiktok", type: "account", name: "example", avatar: `${base}/t1.png` }, { id: "i1", service: "instagram", type: "business", name: "example", avatar: null }].map((c) => ({ displayName: null, isDisconnected: false, isLocked: false, isQueuePaused: false, ...c })) } });
});
const { networks, outsideList, photoOf, refreshPhotos } = await import("../../core/networks.ts"), { linkAccount, disconnect } = await import("../../core/publish.ts"), { createChannel, listGroups, removeEmpty } = await import("../../core/registry.ts"), { run, closeDatabase } = await import("../../core/database.ts"), { createApi } = await import("../../api/server.ts");
const api = createApi(); let home = "";
before(async () => { await new Promise<void>((ok) => fake.listen(0, "127.0.0.1", ok)); base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`; Object.assign(process.env, { BUFFER_API_ORIGIN: base, YOUTUBE_API_ORIGIN: base }); await new Promise<void>((ok) => api.listen(0, "127.0.0.1", ok)); home = `http://127.0.0.1:${(api.address() as AddressInfo).port}`; });
after(() => { fake.close(); api.close(); closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); });
const places = (platform: string) => networks().networks.find((n) => n.platform === platform)!.places, codeOf = (address: string) => address.split("/").at(-1)!.split("?")[0];
let channel = "";

test("networks: a channel only shows up after it connects an account", () => {
  channel = createChannel({ group: "curiosities", name: "Three networks", languages: ["en-US", "pt-BR"], platforms: ["youtube", "shorts", "tiktok"] });
  assert.deepEqual(networks().networks.map((n) => [n.platform, n.places]), [["youtube", []], ["tiktok", []], ["instagram", []]]);
});
test("pictures: they come from YouTube and Buffer, are kept here and never bring the keys", async () => {
  run("INSERT INTO accounts (channel, platform, language, name, token) VALUES (?,'youtube','en-US','My Channel',?)", channel, JSON.stringify({ access: "access-secret", refresh: "refresh-secret", expires: Date.now() + 1e6 }));
  await linkAccount(channel, "tiktok", "en-US", "t1"); seen.length = 0;
  assert.equal(networks().looking, true); await refreshPhotos();
  const yt = places("youtube").find((x) => x.name)!, tk = places("tiktok").find((x) => x.name)!;
  assert.deepEqual([yt.how, tk.how], ["kids", "hand"]);
  assert.equal(photoOf(codeOf(yt.photo!))!.type, "image/jpeg"); assert.equal(photoOf(codeOf(tk.photo!))!.type, "image/png");
  const r = await fetch(home + tk.photo!); assert.equal(r.headers.get("content-type"), "image/png"); assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG);
  assert.equal((await fetch(`${home}/api/photos/..%2Ffactory.db`)).status, 404);
  const text = await (await fetch(`${home}/api/networks`)).text(); assert.doesNotMatch(text, /secret/); assert.equal(networks().pictures[channel].photo, yt.photo);
  const n = seen.length; networks(); await refreshPhotos(); assert.equal(seen.length, n, "a fresh picture isn't asked for again");
});
test("pictures: one that isn't an image leaves the old one, and an account that left takes its picture along", async () => {
  const folder = path.join(data, "accounts"), old = codeOf(places("tiktok").find((x) => x.name)!.photo!), past = new Date(Date.now() - 2 * 86_400_000);
  page = true; for (const f of fs.readdirSync(folder)) fs.utimesSync(path.join(folder, f), past, past);
  const real = Date.now; Date.now = () => real() + 2 * 3_600_000; try { await refreshPhotos(); } finally { Date.now = real; }
  assert.equal(photoOf(old)!.type, "image/png"); assert.ok(seen.filter((x) => x === "/t1.png").length > 1);
  disconnect(channel, "tiktok", "en-US"); assert.equal(places("tiktok").find((x) => x.name), undefined);
});
test("Buffer: the list says which channel already uses each account", async () => {
  await linkAccount(channel, "tiktok", "pt-BR", "t1");
  assert.deepEqual((await outsideList()).map((x) => [x.id, x.used.map((u) => [u.title, u.language])]), [["t1", [["Three networks", "pt-BR"]]], ["i1", []]]);
});
test("deleting: only a channel or a group with nothing inside, and the examples don't come back", async () => {
  assert.throws(() => removeEmpty("channels", channel), /can't be deleted/); assert.throws(() => removeEmpty("groups", "football"), /still has channels/);
  const r = await fetch(`${home}/api/channels/football/delete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); assert.equal(r.status, 200);
  removeEmpty("groups", "football"); assert.equal(listGroups().some((g) => g.id === "football"), false); assert.ok(listGroups().some((g) => g.channels.some((c) => c.id === channel)));
  assert.throws(() => removeEmpty("channels", "football"), /doesn't exist/);
});
