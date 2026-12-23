import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "factory-remote-")); process.env.FACTORY_DATA = folder; process.env.FACTORY_ADDRESS = "";
const { createApi, privateAddress } = await import("../../api/server.ts"), { closeDatabase } = await import("../../core/database.ts");
after(() => { closeDatabase(); fs.rmSync(folder, { recursive: true, force: true }); });

const mine = "my-pc.tail1234.ts.net", user = { "tailscale-user-login": "me@example.com", "x-forwarded-for": "100.64.0.2" };
async function open(address: string) {
  process.env.FACTORY_ADDRESS = address;
  const s = createApi(); await new Promise<void>((r) => s.listen(0, "127.0.0.1", r)); const port = (s.address() as AddressInfo).port;
  const ask = (headers: Record<string, string>, route = "/api/interface", method = "GET") => new Promise<{ code: number; text: string }>((ok, bad) => {
    const r = http.request({ host: "127.0.0.1", port, path: route, method, headers: { host: `127.0.0.1:${port}`, ...(method === "POST" ? { "content-type": "application/json" } : {}), ...headers } }, (a) => { let text = ""; a.on("data", (d) => (text += d)).on("end", () => ok({ code: a.statusCode!, text })); });
    r.on("error", bad); r.end(method === "POST" ? "{}" : undefined);
  });
  return { port, ask, close: () => new Promise((r) => s.close(r)) };
}

test("phone: without an address, only this computer gets in", async () => {
  const { ask, close } = await open("");
  try {
    assert.equal((await ask({})).code, 200);
    assert.equal((await ask({ host: mine, ...user })).code, 403);
    assert.equal((await ask(user)).code, 403, "a proxy that hides the address");
    assert.equal((await ask({ host: "" , ...user })).code, 403);
  } finally { await close(); }
});
test("phone: only the private address gets in, and never from the internet", async () => {
  const { port, ask, close } = await open(`https://${mine}/`);
  try {
    assert.equal((await ask({})).code, 200, "this computer still works");
    assert.equal((await ask({ host: mine, ...user })).code, 200);
    assert.equal((await ask({ host: mine, "x-forwarded-for": "203.0.113.5" })).code, 403, "Funnel doesn't say who is asking");
    assert.equal((await ask({ host: "other.tail1234.ts.net", ...user })).code, 403);
    assert.equal((await ask({ host: "evil.example", "x-forwarded-host": mine, ...user })).code, 403);
    assert.equal((await ask({ host: mine, origin: "https://evil.example", ...user })).code, 403);
    assert.equal((await ask({ host: mine, origin: `http://${mine}`, ...user })).code, 403);
    assert.equal((await ask({ origin: `https://${mine}` })).code, 403);
    const post = { host: mine, origin: `https://${mine}`, ...user };
    assert.equal((await ask(post, "/api/nothing", "POST")).code, 404, "the phone can send requests");
    const c = await ask(post, "/api/accounts/curiosities/connect", "POST"); assert.equal(c.code, 400); assert.match(c.text, /on the computer where the factory runs/);
    assert.equal((await ask({ origin: `http://127.0.0.1:${port}` }, "/api/nothing", "POST")).code, 404);
  } finally { await close(); }
});
test("phone: the address must be from Tailscale", () => {
  for (const x of ["example.com", "192.168.0.10", "ts.net", "my-pc.ts.net.evil.com", "*"]) { process.env.FACTORY_ADDRESS = x; assert.throws(() => privateAddress(), /Tailscale address/, x); }
  process.env.FACTORY_ADDRESS = "";
});
