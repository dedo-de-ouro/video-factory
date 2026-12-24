// Local API. It answers this computer and, if you set FACTORY_ADDRESS, your own devices through Tailscale. Never the internet.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { learn, decideLesson, listLessons } from "../learning/lessons.ts";
import { giveScore, result } from "../learning/score.ts";
import { archive, createChannel, createGroup, listGroups, updateChannel, updateGroup } from "../core/registry.ts";
import { ROOT, languages, videoFolder } from "../core/config.ts";
import { approve, create, readRequest, limit, listVideos, estimateVideo, redo, advance, getVideo, publish, addPlatform } from "../core/factory.ts";
import { accountSettings, disconnect, finishConnection, listAccounts, startConnection } from "../core/publish.ts";
import { getKit, makeKit, markStep } from "../core/kit.ts";
import { prepareRequest } from "../core/request.ts";
import { assertReady, checkSetup } from "../core/setup.ts";
import { archiveStyle, createStyle, exampleFile, listStyles, makeExample, suggestStyle, updateStyle } from "../core/styles.ts";
import { estimate, planNow } from "../core/progress.ts";
import { suggest } from "../core/suggest.ts";
import { UsageError } from "../core/types.ts";
import { platforms } from "../platforms/index.ts";
import { providers } from "../providers/index.ts";
import { freeModels } from "../providers/openrouter.ts";

const PAGE: Record<string, [string, string]> = { "": ["index.html", "text/html"], "app.js": ["app.js", "text/javascript"], "theme.js": ["theme.js", "text/javascript"], "style.css": ["style.css", "text/css"], "themes.css": ["themes.css", "text/css"] };
type Body = Record<string, unknown>;
const TYPES: Record<string, string> = { ".mp4": "video/mp4", ".srt": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".json": "application/json; charset=utf-8" };
export const options = () => ({ groups: listGroups(), styles: listStyles(), languages: languages(), platforms, providers: Object.fromEntries(Object.entries(providers).map(([t, l]) => [t, Object.entries(l).map(([name, p]) => ({ name, missing: p.ready() }))])) });

/** Languages of the screens: each file in web/lang is one, and shows up in the menu by itself. */
export const interfaceLanguages = () => { const folder = path.join(ROOT, "web/lang"); return Object.fromEntries(fs.readdirSync(folder).filter((f) => /^[a-z]{2,3}(-[A-Za-z]{2,4})?\.json$/.test(f)).sort().map((f) => [f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(folder, f), "utf8"))])); };

/** Private Tailscale address allowed to open the factory, such as my-pc.tail1234.ts.net. Empty: this computer only. */
export function privateAddress(): string {
  const address = (process.env.FACTORY_ADDRESS ?? "").trim().toLowerCase().replace(/^https:\/\//, "").replace(/\/$/, "");
  if (address && !/^[a-z0-9-]+(\.[a-z0-9-]+)+\.ts\.net$/.test(address)) throw new UsageError("FACTORY_ADDRESS in .env must be your Tailscale address, such as my-pc.tail1234.ts.net");
  return address;
}

export function createApi() {
  const address = privateAddress();
  // One video at a time: each one already uses several processor cores.
  let queue = Promise.resolve(); const waitingOnes = new Set<string>(), progress = new Map<string, string>();
  const enqueue = (id: string) => { if (waitingOnes.has(id)) return; waitingOnes.add(id); queue = queue.then(() => { waitingOnes.delete(id); return advance(id, (m) => progress.set(id, m)).finally(() => progress.delete(id)); }).catch((e) => console.error(`${id}: ${(e as Error).message}`)); };

  // What went wrong on the way back from a platform, shown once on the channel's page.
  const problems = new Map<string, string>();
  const server = http.createServer(async (req, res) => {
    const respond = (code: number, body: unknown) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); };
    try {
      // Stops a website open in the browser from using the factory behind the scenes.
      const host = (req.headers.host ?? "").replace(/:\d+$/, ""), origin = req.headers.origin;
      const remote = host === address || Object.keys(req.headers).some((h) => h.startsWith("x-forwarded-"));
      // Tailscale says who is asking, except when the address was opened to the whole internet (Funnel).
      const allowed = remote ? Boolean(address) && host === address && Boolean(req.headers["tailscale-user-login"]) : ["127.0.0.1", "localhost"].includes(host);
      if (!allowed || (origin && origin !== (remote ? `https://${address}` : `http://${req.headers.host}`))) return respond(403, { error: "Access denied" });
      const parts = new URL(req.url ?? "/", "http://x").pathname.split("/").filter(Boolean).map(decodeURIComponent), route = `${req.method} /${parts.map((p, i) => (i === 2 ? ":id" : p)).join("/")}`, id = parts[2];
      const query = new URL(req.url ?? "/", "http://x").searchParams;
      if (route === "GET /" && query.has("state")) {
        const { channel, problem } = await finishConnection(query.get("state")!, query.get("code"));
        if (channel && problem) problems.set(channel, problem);
        res.writeHead(303, { Location: channel ? `/#accounts/${encodeURIComponent(channel)}` : "/#channels", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
        return void res.end();
      }
      const page = req.method === "GET" && parts.length < 2 && Object.hasOwn(PAGE, parts[0] ?? "") ? PAGE[parts[0] ?? ""] : null;
      if (page) {
        res.writeHead(200, { "Content-Type": `${page[1]}; charset=utf-8`, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache", "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'" });
        return void res.end(fs.readFileSync(path.join(ROOT, "web", page[0])));
      }
      let body: Body = {};
      if (req.method === "POST") {
        if (!req.headers["content-type"]?.startsWith("application/json")) return respond(415, { error: "Send application/json" });
        const chunks: Buffer[] = []; let n = 0;
        for await (const p of req) { n += (p as Buffer).length; if (n > 200_000) return respond(413, { error: "The request is too large" }); chunks.push(p as Buffer); }
        try { body = JSON.parse(Buffer.concat(chunks).toString() || "{}") as Body; } catch { return respond(400, { error: "Invalid JSON" }); }
        if (typeof body !== "object" || !body || Array.isArray(body)) return respond(400, { error: "Send a JSON object" });
      }
      const text = (k: string) => (body[k] === undefined || body[k] === null ? "" : String(body[k]));
      switch (route) {
        case "GET /api/options": return respond(200, options());
        case "GET /api/free-models": return respond(200, await freeModels());
        case "POST /api/free-models": return respond(200, await freeModels(true));
        case "GET /api/interface": return respond(200, interfaceLanguages());
        case "GET /api/setup": return respond(200, await checkSetup());
        case "POST /api/suggest": return respond(200, await suggest(text("idea"), text("group")));
        case "POST /api/groups": return respond(201, { id: createGroup(body) });
        case "POST /api/groups/:id": updateGroup(id, body); return respond(200, { id });
        case "POST /api/channels": return respond(201, { id: createChannel(body) });
        case "POST /api/channels/:id": updateChannel(id, body); return respond(200, { id });
        case "POST /api/groups/:id/archive": case "POST /api/channels/:id/archive":
          if (typeof body.archived !== "boolean") throw new UsageError("Set archived to true or false.");
          archive(parts[1] as "groups" | "channels", id, body.archived); return respond(200, { id });
        case "POST /api/styles": return respond(201, { id: createStyle(body) });
        case "POST /api/suggest-style": return respond(200, await suggestStyle(text("idea")));
        case "POST /api/styles/:id": updateStyle(id, body); return respond(200, { id });
        case "POST /api/styles/:id/archive": if (typeof body.archived !== "boolean") throw new UsageError("Set archived to true or false."); archiveStyle(id, body.archived); return respond(200, { id });
        case "POST /api/styles/:id/example": if (!listStyles().some((s) => s.id === id)) throw new UsageError(`Style "${id}" doesn't exist.`); makeExample(id).catch((e) => console.error(`Example of ${id}: ${(e as Error).message}`)); return respond(202, { id });
        case "GET /api/styles/:id/example": {
          const file = exampleFile(id); if (!file) return respond(404, { error: "This style has no example yet" });
          res.writeHead(200, { "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache" }); return void res.end(fs.readFileSync(file));
        }
        case "GET /api/kits/:id": return respond(200, getKit(id, query.get("language") ?? ""));
        case "POST /api/kits/:id": await makeKit(id, text("language")); return respond(200, getKit(id, text("language")));
        case "POST /api/kits/:id/step": markStep(id, text("language"), text("platform"), text("step"), body.done === true); return respond(200, { id });
        case "GET /api/accounts/:id": { const problem = problems.get(id) ?? null; problems.delete(id); return respond(200, { ...listAccounts(id), problem }); }
        case "POST /api/accounts/:id/connect":
          if (remote) throw new UsageError("Connect this account on the computer where the factory runs. After that, you can publish from any device.");
          return respond(200, { url: startConnection(id, text("platform"), text("language"), `http://127.0.0.1:${(server.address() as AddressInfo).port}`) });
        case "POST /api/accounts/:id/disconnect": disconnect(id, text("platform"), text("language")); return respond(200, { id });
        case "POST /api/accounts/:id": accountSettings(id, text("platform"), text("language"), body.kids, body.auto ?? null); return respond(200, { id });
        case "POST /api/forecast": return respond(200, { usd: await estimateVideo(text("video"), Number(body.duration), Number(body.formats)) });
        case "POST /api/time": return respond(200, { ...estimate(prepareRequest({ ...body, topic: "time" })), plan: planNow() });
        case "GET /api/videos": return respond(200, listVideos().map((v) => ({ ...v, queued: waitingOnes.has(v.id) })));
        case "POST /api/videos": { await assertReady(prepareRequest(body)); const createdId = create(body); enqueue(createdId); return respond(201, { id: createdId }); }
        case "GET /api/videos/:id": return respond(200, { ...await getVideo(id), queued: waitingOnes.has(id), progress: progress.get(id) ?? null });
        case "POST /api/videos/:id/resume": readRequest(id); enqueue(id); return respond(202, { id });
        case "POST /api/videos/:id/approve": { const step = approve(id, text("step")); enqueue(id); return respond(202, { id, step }); }
        case "POST /api/videos/:id/redo": redo(id, text("step"), text("correction"), text("scene") || null); enqueue(id); return respond(202, { id });
        case "POST /api/videos/:id/platforms": addPlatform(id, text("platform")); return respond(200, { id });
        case "POST /api/videos/:id/publish": {
          publish(id, text("platform"), text("language"), { visibility: text("visibility"), ai: typeof body.ai === "boolean" ? body.ai : undefined, again: body.again === true }, (m) => progress.set(id, m)).catch((e) => console.error(`${id}: ${(e as Error).message}`)).finally(() => progress.delete(id));
          return respond(202, { id });
        }
        case "POST /api/videos/:id/limit": limit(id, Number(body.usd)); return respond(200, { id });
        case "POST /api/videos/:id/score": giveScore(id, Number(body.score), text("comment")); return respond(201, { id });
        case "POST /api/videos/:id/result": return respond(201, result(id, text("platform"), text("language"), text("period"), (body.metrics ?? {}) as object));
        case "GET /api/lessons": return respond(200, listLessons());
        case "POST /api/learn": return respond(200, await learn(text("channel"), text("provider") || undefined));
        case "POST /api/lessons/:id": { const e = text("state"); if (e !== "approved" && e !== "rejected" && e !== "undone") throw new UsageError("state accepts approved, rejected or undone."); decideLesson(Number(id), e); return respond(200, { id }); }
      }
      if (req.method === "GET" && parts[0] === "api" && parts[1] === "videos" && parts[3] === "files") return sendFile(req, res, id, parts.slice(4)) || respond(404, { error: "File not found" });
      respond(404, { error: "Address not found" });
    } catch (e) {
      if (e instanceof UsageError || e instanceof URIError) return respond(400, { error: e.message });
      console.error(e); respond(500, { error: "Internal error. Check the terminal." });
    }
  });
  server.on("listening", () => { for (const v of listVideos()) if (v.status === "running") enqueue(v.id); });
  return server;
}

function sendFile(req: http.IncomingMessage, res: http.ServerResponse, id: string, parts: string[]): boolean {
  readRequest(id);
  const base = videoFolder(id), target = path.resolve(base, ...parts), kind = TYPES[path.extname(target)];
  if (!target.startsWith(base + path.sep) || !kind || !fs.existsSync(target) || !fs.statSync(target).isFile()) return false;
  const total = fs.statSync(target).size, m = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/), ini = m ? Number(m[1]) : 0, end = m?.[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
  if (ini > end) { res.writeHead(416, { "Content-Range": `bytes */${total}` }).end(); return true; }
  res.writeHead(m ? 206 : 200, { "Content-Type": kind, "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes", "Content-Length": end - ini + 1, ...(m ? { "Content-Range": `bytes ${ini}-${end}/${total}` } : {}) });
  // Closing the page halfway must let go of the file, or Windows keeps it locked.
  const file = fs.createReadStream(target, { start: ini, end: end }).on("error", () => res.destroy());
  res.on("close", () => file.destroy()); file.pipe(res);
  return true;
}
