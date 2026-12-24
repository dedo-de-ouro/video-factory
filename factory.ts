#!/usr/bin/env node
import fs from "node:fs";
import { parseArgs } from "node:util";
import { UsageError } from "./core/types.ts";

// Node calls its own SQLite experimental. The notice means nothing to whoever uses the factory.
const warn = process.listeners("warning"); process.removeAllListeners("warning");
process.on("warning", (w) => { if (w.name !== "ExperimentalWarning") for (const show of warn) show(w); });

const HELP = `Video Factory

  node factory.ts setup                          prepares the voice and shows what is missing on this computer
  node factory.ts create <request.json>          creates from the file and starts right away
  node factory.ts create --channel X --topic "..."   creates directly; accepts --duration --languages --platforms --scenes --limit
  node factory.ts channels                       shows the groups and channels
  node factory.ts register <group.json>          creates a group with its channels (see templates/)
  node factory.ts resume <id>                    continues from where it stopped
  node factory.ts approve <id>                   approves what is waiting and continues
  node factory.ts redo <id> <step> ["correction"] [--scene name]
  node factory.ts show <id> | list | options
  node factory.ts publish <id> <platform> <language> --visibility private|unlisted|public
  node factory.ts limit <id> <dollars>           changes the spending limit
  node factory.ts score <id> <0-100> ["comment"]
  node factory.ts result <id> <platform> <language> <24h|7d|28d> --retention --clicks --engagement --followers
  node factory.ts learn <channel>                looks for patterns and proposes lessons
  node factory.ts lessons | lesson <number> <approved|rejected|undone>
  node factory.ts serve [--port 4600]            opens the screen and the API on this computer
  node factory.ts open [--port 4600]             prepares what is missing, starts the factory and opens it in the browser
  node factory.ts shortcut                       puts an icon that does the same on the Windows desktop`;

const { values: o, positionals: [command, ...a] } = (() => { try { return parseArgs({ allowPositionals: true, options: Object.fromEntries(["channel", "topic", "duration", "languages", "platforms", "scenes", "limit", "scene", "port", "retention", "clicks", "engagement", "followers", "visibility"].map((n) => [n, { type: "string" as const }])) }); } catch (e) { console.error((e as Error).message); process.exit(2); } })() as { values: Record<string, string | undefined>; positionals: string[] };
const list = (v?: string) => v?.split(",").map((x) => x.trim()).filter(Boolean);
const num = (v?: string) => (v === undefined ? undefined : Number(v.replace(",", ".")));
const need = (v: string | undefined, name: string) => v ?? (() => { throw new UsageError(`Missing: ${name}\n\n${HELP}`); })();

/** Prepares the voice and shows what is missing. False when something still is. */
async function setup(advice: string): Promise<boolean> {
  const s = await import("./core/setup.ts");
  let failed = "";
  try { await s.prepareVoice((m) => console.log(m)); } catch (e) { failed = (e as Error).message; }
  const checks = await s.checkSetup(), missing = checks.filter((c) => c.problem);
  console.log(`\n${s.describe(checks.map((c) => (failed && c.name === "Voice" ? { ...c, command: undefined } : c)))}`);
  if (failed) console.log(`\nThe voice couldn't be prepared: ${failed}`);
  if (missing.length) { process.exitCode = 1; console.log(`\n${advice}`); }
  return !missing.length;
}
async function serve(port: number, ready?: () => void) {
  const { createApi, privateAddress } = await import("./api/server.ts"), { checkAis } = await import("./core/ais.ts"), s = createApi(), address = privateAddress();
  // So the screens already know the models to choose from.
  checkAis().catch(() => {});
  s.on("error", (e: NodeJS.ErrnoException) => { console.error(e.code === "EADDRINUSE" ? `Port ${port} is busy. The factory may already be open: try http://127.0.0.1:${port}\nTo use another port: node factory.ts serve --port ${port + 1}` : e.message); process.exit(1); });
  s.listen(port, "127.0.0.1", () => { console.log(`Factory open at http://127.0.0.1:${port}\n${address ? `On your other devices: https://${address}\n` : ""}Keep this window open. To close the factory, press Ctrl+C.`); ready?.(); });
}

async function primary() {
  if (!command || command === "help") return console.log(HELP);
  const f = await import("./core/factory.ts"), n = await import("./learning/score.ts"), l = await import("./learning/lessons.ts");
  const show = async (id: string) => {
    const v = await f.getVideo(id);
    console.log(`\n${v.id}\nFolder: ${v.folder}\n${v.steps.map((e) => `  ${{ done: "[ok]", running: "[..]", waiting: "[??]", error: "[!!]", pending: "[  ]" }[e.state]} ${e.step}${e.detail ? `: ${e.detail}` : ""}`).join("\n")}\nSpent: US$ ${v.spent_usd.toFixed(2)} of ${v.request.limit_usd.toFixed(2)}`);
    if (v.forecast?.paidCount) console.log(`Paid scenes to generate: ${v.forecast.paidCount}, about US$ ${v.forecast.usd.toFixed(2)}${v.forecast.unknown ? `, plus ${v.forecast.unknown} with no price known in advance` : ""}`);
    if (v.status === "waiting") console.log(`\nCheck it and answer:\n  node factory.ts approve ${id}\n  node factory.ts redo ${id} ${v.step === "preview" ? "scenes" : v.step} "what to change"`);
  };
  const proceed = async (id: string) => { console.log(id); try { await f.advance(id, (m) => console.log(`  ${m}`)); } finally { await show(id); } };
  switch (command) {
    case "create": {
      let p: unknown;
      if (a[0]) { try { p = JSON.parse(fs.readFileSync(a[0], "utf8")); } catch (e) { throw new UsageError(`Couldn't read ${a[0]}: ${(e as Error).message}`); } }
      else p = Object.fromEntries(Object.entries({ channel: o.channel, topic: o.topic, duration: num(o.duration), languages: list(o.languages), platforms: list(o.platforms), scenes: o.scenes, limit_usd: num(o.limit) }).filter(([, v]) => v !== undefined));
      await (await import("./core/setup.ts")).assertReady((await import("./core/request.ts")).prepareRequest(p));
      return proceed(f.create(p));
    }
    case "channels": { const g = (await import("./core/registry.ts")).listGroups().filter((x) => !x.archived); return console.log(g.map((x) => `${x.name}\n${x.channels.filter((c) => !c.archived).map((c) => `  ${c.id}  ${c.name} (${c.languages.join(", ")}; ${c.platforms.join(", ")})`).join("\n") || "  no channels"}`).join("\n") || "No groups yet."); }
    case "register": {
      let g: unknown;
      try { g = JSON.parse(fs.readFileSync(need(a[0], "group file"), "utf8")); } catch (e) { throw e instanceof UsageError ? e : new UsageError(`Couldn't read ${a[0]}: ${(e as Error).message}`); }
      if (typeof g !== "object" || !g || Array.isArray(g)) throw new UsageError("The file must contain a group.");
      (await import("./core/registry.ts")).createGroup(g as Record<string, unknown>); return console.log("Group registered. See it with: node factory.ts channels");
    }
    case "resume": return proceed(need(a[0], "id"));
    case "approve": f.approve(need(a[0], "id")); return proceed(a[0]);
    case "redo": f.redo(need(a[0], "id"), need(a[1], "step"), a[2], o.scene ?? null); return proceed(a[0]);
    case "show": return show(need(a[0], "id"));
    case "list": { const v = f.listVideos(); return console.log(v.length ? v.map((x) => `${x.id}  ${x.step ? `${x.step}: ` : ""}${x.status}`).join("\n") : "No videos yet."); }
    case "publish": await f.publish(need(a[0], "id"), need(a[1], "platform"), need(a[2], "language"), { visibility: o.visibility }, (m) => console.log(`  ${m}`)); return console.log((await f.getVideo(a[0])).posts.find((x) => x.platform === a[1] && x.language === a[2])!.url);
    case "limit": f.limit(need(a[0], "id"), num(need(a[1], "dollars"))!); return show(a[0]);
    case "score": n.giveScore(need(a[0], "id"), num(need(a[1], "score"))!, a[2]); return console.log("Score saved.");
    case "result": {
      const r = n.result(need(a[0], "id"), need(a[1], "platform"), need(a[2], "language"), need(a[3], "period"), { retention: num(o.retention), clicks: num(o.clicks), engagement: num(o.engagement), followers: num(o.followers) });
      return console.log(r.score === null ? `Saved. The real score appears once there are 5 videos to compare; there are ${r.compared}.` : `Real score: ${r.score} (compared with ${r.compared} videos)`);
    }
    case "learn": { const r = await l.learn(need(a[0], "channel")); return console.log(`${r.proposed} lessons proposed. ${r.reason}`); }
    case "lessons": { const v = l.listLessons(); return console.log(v.length ? v.map((x) => `${x.id}. [${x.state}] ${x.channel}/${x.skill}: ${x.text}\n   evidence: ${(JSON.parse(x.evidence) as string[]).join(", ")}`).join("\n") : "No lessons yet."); }
    case "lesson": if (!["approved", "rejected", "undone"].includes(a[1])) throw new UsageError("The decision accepts approved, rejected or undone."); l.decideLesson(Number(need(a[0], "number")), need(a[1], "decision") as "approved"); return console.log("Done.");
    case "options": { const s = (await import("./api/server.ts")).options(); return console.log(`Channels: ${s.groups.filter((g) => !g.archived).flatMap((g) => g.channels).filter((c) => !c.archived).map((c) => c.id).join(", ")}\nLanguages: ${Object.keys(s.languages).join(", ")}\nPlatforms: ${Object.keys(s.platforms).join(", ")}\n${Object.entries(s.providers).map(([t, v]) => `${t}: ${v.map((x) => x.name + (x.missing ? ` (${x.missing})` : " (ready)")).join("; ")}`).join("\n")}`); }
    case "setup": if (await setup("Install what is missing, open a new terminal in this folder and run again: npm run setup")) console.log("\nAll set. Now run: npm start"); return;
    case "serve": return serve(num(o.port) ?? 4600);
    case "open": {
      const port = num(o.port) ?? 4600, { alreadyOpen, openBrowser } = await import("./core/desktop.ts"), show = () => openBrowser(`http://127.0.0.1:${port}`);
      if (await alreadyOpen(port)) { console.log("The factory is already open. Showing it in the browser."); return show(); }
      console.log("Checking this computer...");
      if (await setup("Install or prepare what is missing, as shown above.")) { console.log(""); await serve(port, show); }
      return;
    }
    case "shortcut": return console.log(`Shortcut created: ${await (await import("./core/desktop.ts")).createShortcut()}`);
    default: throw new UsageError(`Command "${command}" doesn't exist.\n\n${HELP}`);
  }
}
primary().catch((e) => { console.error(`\n${e instanceof UsageError || !process.env.FACTORY_DETAILS ? (e as Error).message : (e as Error).stack}`); process.exitCode = 1; });
