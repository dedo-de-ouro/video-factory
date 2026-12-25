// Local API. It answers this computer and, if you set FACTORY_ADDRESS, your own devices through Tailscale. Never the internet.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { learn, decideLesson, listLessons } from "../learning/lessons.ts";
import { giveScore, result } from "../learning/score.ts";
import { removeEmpty, archive, createChannel, createGroup, listGroups, updateChannel, updateGroup } from "../core/registry.ts";
import { ROOT, languages, videoFolder } from "../core/config.ts";
import { approve, create, readRequest, limit, estimateVideo, redo, getVideo, publish, publishAll, addPlatform, discard, listVideos, schedule, stateOf } from "../core/factory.ts";
import { changePlan, createPilot, planOf, swap } from "../core/plan.ts";
import { readKey } from "../platforms/buffer.ts";
import { agenda } from "../core/today.ts";
import { accountSettings, disconnect, linkAccount, markPosted, finishConnection, listAccounts, startConnection, testOutside } from "../core/publish.ts";
import { addAi, checkAis, listAis, removeAi, testAi, updateAi, aiById, standIn } from "../core/ais.ts";
import { configure, doAgain, dropTry, getTry, isHeld, keepReview, restyle, saveScript, startTry } from "../core/edit.ts";
import { changeGeneral, flowOf, general, generalView } from "../core/flow.ts";
import { scenePictures } from "../core/pictures.ts";
import { authorsOf, sceneStates } from "../core/steps.ts";
import { bringScripts, checkScripts } from "../core/bring.ts";
import { createQueue, listQueue, queueState } from "../core/queue.ts";
import { doing } from "../core/doing.ts";
import { networks, outsideList, photoOf } from "../core/networks.ts";
import { getKit, makeKit, markStep } from "../core/kit.ts";
import { prepareRequest } from "../core/request.ts";
import { assertReady, checkSetup } from "../core/setup.ts";
import { benchView, startBench } from "../core/bench.ts";
import { bestNow, labCatalog, labFile, labView, startLab } from "../core/lab.ts";
import { archiveStyle, createStyle, exampleFile, favoriteStyle, listStyles, makeExample, suggestStyle, updateStyle } from "../core/styles.ts";
import { estimate, planNow } from "../core/progress.ts";
import { suggest } from "../core/suggest.ts";
import { UsageError } from "../core/types.ts";
import { platforms } from "../platforms/index.ts";
import { providers } from "../providers/index.ts";
import { freeModels, freeToday } from "../providers/openrouter.ts";

const PAGE: Record<string, [string, string]> = { "": ["index.html", "text/html"], "app.js": ["app.js", "text/javascript"], "theme.js": ["theme.js", "text/javascript"], "style.css": ["style.css", "text/css"], "themes.css": ["themes.css", "text/css"] };
type Body = Record<string, unknown>;
const TYPES: Record<string, string> = { ".mp4": "video/mp4", ".srt": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".json": "application/json; charset=utf-8", ".jpg": "image/jpeg", ".png": "image/png", ".wav": "audio/wav" };
export const options = () => ({ ais: listAis(), flow: generalView(), groups: listGroups(), styles: listStyles(), languages: languages(), platforms, providers: Object.fromEntries(Object.entries(providers).map(([t, l]) => [t, Object.entries(l).map(([name, p]) => ({ name, missing: p.ready() }))])) });

/** Languages of the screens: each file in web/lang is one, and shows up in the menu by itself. */
export const interfaceLanguages = () => { const folder = path.join(ROOT, "web/lang"); return Object.fromEntries(fs.readdirSync(folder).filter((f) => /^[a-z]{2,3}(-[A-Za-z]{2,4})?\.json$/.test(f)).sort().map((f) => [f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(folder, f), "utf8"))])); };

/** Private Tailscale address allowed to open the factory, such as my-pc.tail1234.ts.net. Empty: this computer only. */
export function privateAddress(): string {
  const address = (process.env.FACTORY_ADDRESS ?? "").trim().toLowerCase().replace(/^https:\/\//, "").replace(/\/$/, "");
  if (address && !/^[a-z0-9-]+(\.[a-z0-9-]+)+\.ts\.net$/.test(address)) throw new UsageError("FACTORY_ADDRESS in .env must be your Tailscale address, such as my-pc.tail1234.ts.net");
  return address;
}

const placeOf = (id: string) => { const v = listQueue().find((x) => x.id === id); return { queued: v?.queued ?? false, stage: v?.stage ?? null, held: v?.held ?? false, waiting: v?.waiting ?? null }; };

export function createApi() {
  const address = privateAddress();
  // One video at a time in each line: drawing and rendering already use several processor cores.
  const progress = new Map<string, string>(), queue = createQueue((id, m) => (m === null ? progress.delete(id) : progress.set(id, m))), { enqueue } = queue;
  const pilot = createPilot(queue, (id, m) => (m === null ? progress.delete(id) : progress.set(id, m)));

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
        for await (const p of req) { n += (p as Buffer).length; if (n > (parts[1] === "scripts" ? 2_000_000 : 200_000)) return respond(413, { error: "The request is too large" }); chunks.push(p as Buffer); }
        try { body = JSON.parse(Buffer.concat(chunks).toString() || "{}") as Body; } catch { return respond(400, { error: "Invalid JSON" }); }
        if (typeof body !== "object" || !body || Array.isArray(body)) return respond(400, { error: "Send a JSON object" });
      }
      const text = (k: string) => (body[k] === undefined || body[k] === null ? "" : String(body[k]));
      switch (route) {
        case "GET /api/options": return respond(200, options());
        case "GET /api/free-models": return respond(200, { ...await freeModels(), best: await bestNow() });
        case "POST /api/free-models": { const l = await freeModels(true); return respond(200, { ...l, best: await bestNow() }); }
        case "GET /api/free-today": return respond(200, await freeToday().catch(() => null));
        case "GET /api/ais": return respond(200, await checkAis());
        case "POST /api/ais": return respond(201, { id: await addAi(body) });
        case "POST /api/ais/:id": await updateAi(id, body); return respond(200, { id });
        case "POST /api/ais/:id/test": { const a = aiById(id); if (!a) throw new UsageError("This AI isn't on the list."); await testAi(a.provider); return respond(200, { id }); }
        case "POST /api/ais/:id/remove": removeAi(id, body.removed); return respond(200, { id });
        case "GET /api/tests": return respond(200, benchView());
        case "POST /api/tests": startBench(body).catch((e) => console.error((e as Error).message)); return respond(202, benchView());
        case "GET /api/lab": return respond(200, { ...labView(), catalog: await labCatalog() });
        case "GET /api/lab/:id": return id === "results" ? respond(200, labView()) : respond(404, { error: "Address not found" });
        case "POST /api/lab": { const { done } = await startLab(body); done.catch((e) => console.error((e as Error).message)); return respond(202, labView()); }
        case "GET /api/lab/:id/file": { const file = labFile(id); return file ? void sendPart(req, res, file, TYPES[path.extname(file)]) : respond(404, { error: "Address not found" }); }
        case "POST /api/flow": changeGeneral(body); return respond(200, generalView());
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
        case "POST /api/groups/:id/delete": case "POST /api/channels/:id/delete": removeEmpty(parts[1] as "groups" | "channels", id); return respond(200, { id });
        case "POST /api/styles": return respond(201, { id: createStyle(body) });
        case "POST /api/suggest-style": return respond(200, await suggestStyle(text("idea")));
        case "POST /api/styles/:id": updateStyle(id, body); return respond(200, { id });
        case "POST /api/styles/:id/archive": if (typeof body.archived !== "boolean") throw new UsageError("Set archived to true or false."); archiveStyle(id, body.archived); return respond(200, { id });
        case "POST /api/styles/:id/favorite": if (typeof body.favorite !== "boolean") throw new UsageError("Set favorite to true or false."); favoriteStyle(id, body.favorite); return respond(200, { id });
        case "POST /api/styles/:id/example": if (!listStyles().some((s) => s.id === id)) throw new UsageError(`Style "${id}" doesn't exist.`); makeExample(id).catch((e) => console.error(`Example of ${id}: ${(e as Error).message}`)); return respond(202, { id });
        case "GET /api/styles/:id/example": {
          const file = exampleFile(id); if (!file) return respond(404, { error: "This style has no example yet" });
          res.writeHead(200, { "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache" }); return void res.end(fs.readFileSync(file));
        }
        case "GET /api/kits/:id": return respond(200, getKit(id, query.get("language") ?? ""));
        case "POST /api/kits/:id": await makeKit(id, text("language")); return respond(200, getKit(id, text("language")));
        case "POST /api/kits/:id/step": markStep(id, text("language"), text("platform"), text("step"), body.done === true); return respond(200, { id });
        case "GET /api/networks": return respond(200, networks());
        case "GET /api/networks/:id": if (id !== "outside") return respond(404, { error: "Address not found" }); readKey(); return respond(200, await outsideList());
        case "GET /api/photos/:id": {
          const p = photoOf(id); if (!p) return respond(404, { error: "Address not found" });
          res.writeHead(200, { "Content-Type": p.type, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=86400" }); return void res.end(p.bytes);
        }
        case "GET /api/accounts/:id": { const problem = problems.get(id) ?? null; problems.delete(id); return respond(200, { ...listAccounts(id), problem }); }
        case "POST /api/accounts/:id/connect":
          if (remote) throw new UsageError("Connect this account on the computer where the factory runs. After that, you can publish from any device.");
          return respond(200, { url: startConnection(id, text("platform"), text("language"), `http://127.0.0.1:${(server.address() as AddressInfo).port}`) });
        case "POST /api/accounts/:id/disconnect": disconnect(id, text("platform"), text("language")); return respond(200, { id });
        case "POST /api/accounts/:id": accountSettings(id, text("platform"), text("language"), body.kids, body.auto ?? null); return respond(200, { id });
        case "POST /api/forecast": return respond(200, { usd: await estimateVideo(text("video"), Number(body.duration), Number(body.formats)) });
        case "POST /api/time": return respond(200, { ...estimate(prepareRequest({ ...body, topic: "time" })), plan: planNow() });
        case "GET /api/videos": return respond(200, query.has("discarded") ? listVideos(true) : listQueue());
        case "GET /api/agenda": return respond(200, agenda());
        case "GET /api/plan/:id": return respond(200, planOf(id));
        case "POST /api/plan/:id": changePlan(id, body); await pilot.follow(id); void pilot.tick(); return respond(200, planOf(id));
        case "POST /api/plan/:id/swap": await swap(id, text("a"), text("b"), (v, m) => progress.set(v, m)).finally(() => { progress.delete(text("a")); progress.delete(text("b")); }); return respond(200, planOf(id));
        case "POST /api/plan/:id/test": { readKey(); const found = await testOutside(id); void pilot.tick(); return respond(200, { found, plan: planOf(id) }); }
        case "POST /api/accounts/:id/link": await linkAccount(id, text("platform"), text("language"), text("account")); void pilot.tick(); return respond(200, planOf(id));
        case "POST /api/videos": { await assertReady(prepareRequest(body)); const createdId = create(body); enqueue(createdId); return respond(201, { id: createdId }); }
        case "POST /api/topics": {
          const { topics, ...rest } = body;
          if (!Array.isArray(topics) || !topics.length || topics.length > 50) throw new UsageError("Send from 1 to 50 topics.");
          // Checks them all before creating any, so an error doesn't leave half of the list behind.
          const requests = topics.map((topic) => ({ ...rest, topic }));
          await assertReady(requests.map((r) => prepareRequest(r))[0]);
          const ids = requests.map((r) => create(r)); const held = general().ready === "wait"; for (const i of ids) enqueue(i, held);
          return respond(201, { ids });
        }
        case "POST /api/scripts": { const ids = await bringScripts(body), held = general().ready === "wait"; for (const i of ids) enqueue(i, held); return respond(201, { ids }); }
        case "POST /api/scripts/:id": if (id !== "check") return respond(404, { error: "Address not found" }); return respond(200, await checkScripts(body));
        case "GET /api/doing": return respond(200, doing());
        case "GET /api/queue": return respond(200, { ...queueState(), videos: listQueue() });
        case "POST /api/queue/:id": {
          if (id === "send") queue.send(body.ids); else if (id === "remove") queue.remove(body.ids); else if (id === "order") queue.order(body.ids); else if (id === "pause") queue.pause(body.paused); else if (id === "style") restyle(body.ids, body.style); else return respond(404, { error: "Address not found" });
          return respond(200, { ...queueState(), videos: listQueue() });
        }
        case "GET /api/videos/:id": return respond(200, { ...await getVideo(id), ...placeOf(id), progress: progress.get(id) ?? null, flow: flowOf(readRequest(id), isHeld(id)), authors: authorsOf(id), other: getTry(id), scenes: sceneStates(id, readRequest(id), stateOf(id, "scenes") === "done"), then: standIn()?.id ?? null });
        case "GET /api/videos/:id/pictures": return respond(200, await scenePictures(id, readRequest(id)));
        case "POST /api/videos/:id/setup": configure(id, body); return respond(200, { id });
        case "POST /api/videos/:id/script": { const r = saveScript(id, body); if (r.again) enqueue(id); return respond(200, r); }
        case "POST /api/videos/:id/try": startTry(id, body).catch((e) => console.error(`${id}: ${(e as Error).message}`)); return respond(202, { id });
        case "POST /api/videos/:id/keep-review": keepReview(id); return respond(200, { id });
        case "POST /api/videos/:id/again": doAgain(id, body); enqueue(id); return respond(202, { id });
        case "POST /api/videos/:id/drop-try": dropTry(id); return respond(200, { id });
        case "POST /api/videos/:id/resume": readRequest(id); enqueue(id); return respond(202, { id });
        case "POST /api/videos/:id/pass": readRequest(id); queue.pass(id, text("ai")); return respond(202, { id });
        case "POST /api/videos/:id/approve": { const step = approve(id, text("step")); enqueue(id); return respond(202, { id, step }); }
        case "POST /api/videos/:id/redo": redo(id, text("step"), text("correction"), text("scene") || null); enqueue(id); return respond(202, { id });
        case "POST /api/videos/:id/platforms": addPlatform(id, text("platform")); return respond(200, { id });
        case "POST /api/videos/:id/publish": {
          publish(id, text("platform"), text("language"), { visibility: text("visibility"), ai: typeof body.ai === "boolean" ? body.ai : undefined, again: body.again === true }, (m) => progress.set(id, m)).catch((e) => console.error(`${id}: ${(e as Error).message}`)).finally(() => progress.delete(id));
          return respond(202, { id });
        }
        case "POST /api/videos/:id/publish-all": publishAll(id, body.targets, body.visibility, (m) => progress.set(id, m)).catch((e) => console.error(`${id}: ${(e as Error).message}`)).finally(() => progress.delete(id)); return respond(202, { id });
        case "POST /api/videos/:id/discard": if (typeof body.on !== "boolean") throw new UsageError("Set on to true or false."); discard(id, body.on); return respond(200, { id });
        case "POST /api/videos/:id/schedule": (await schedule(id, body.at, (m) => progress.set(id, m))).sending.catch((e) => console.error(e)).finally(() => progress.delete(id)); return respond(200, agenda());
        case "POST /api/videos/:id/posted": markPosted(id, readRequest(id), text("platform"), text("language"), body.done); return respond(200, agenda());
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
  server.on("listening", () => { queue.start(); pilot.start(); }); server.on("close", () => { queue.close(); pilot.close(); });
  return server;
}

function sendFile(req: http.IncomingMessage, res: http.ServerResponse, id: string, parts: string[]): boolean {
  readRequest(id);
  const base = videoFolder(id), target = path.resolve(base, ...parts), kind = TYPES[path.extname(target)];
  if (!target.startsWith(base + path.sep) || !kind || !fs.existsSync(target) || !fs.statSync(target).isFile()) return false;
  return sendPart(req, res, target, kind);
}
/** Sends a file, or only the part the player asked for. */
function sendPart(req: http.IncomingMessage, res: http.ServerResponse, target: string, kind: string): boolean {
  const total = fs.statSync(target).size, m = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/), ini = m ? Number(m[1]) : 0, end = m?.[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
  if (ini > end) { res.writeHead(416, { "Content-Range": `bytes */${total}` }).end(); return true; }
  res.writeHead(m ? 206 : 200, { "Content-Type": kind, "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes", "Content-Length": end - ini + 1, ...(m ? { "Content-Range": `bytes ${ini}-${end}/${total}` } : {}) });
  // Closing the page halfway must let go of the file, or Windows keeps it locked.
  const file = fs.createReadStream(target, { start: ini, end: end }).on("error", () => res.destroy());
  res.on("close", () => file.destroy()); file.pipe(res);
  return true;
}
