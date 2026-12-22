#!/usr/bin/env node
import fs from "node:fs";
import { parseArgs } from "node:util";
import { UsageError } from "./core/types.ts";

const HELP = `Video Factory

  factory create <request.json>          creates from the file and starts right away
  factory create --channel X --topic "..."   creates directly; accepts --duration --languages --platforms --scenes --limit
  factory channels                       shows the groups and channels
  factory register <group.json>          creates a group with its channels (see templates/)
  factory resume <id>                    continues from where it stopped
  factory approve <id>                   approves what is waiting and continues
  factory redo <id> <step> ["correction"] [--scene name]
  factory show <id> | list | options
  factory publish <id> <platform> <language> --visibility private|unlisted|public
  factory limit <id> <dollars>           changes the spending limit
  factory score <id> <0-100> ["comment"]
  factory result <id> <platform> <language> <24h|7d|28d> --retention --clicks --engagement --followers
  factory learn <channel>                looks for patterns and proposes lessons
  factory lessons | lesson <number> <approved|rejected|undone>
  factory serve [--port 4600]            opens the screen and the API on this computer`;

const { values: o, positionals: [command, ...a] } = (() => { try { return parseArgs({ allowPositionals: true, options: Object.fromEntries(["channel", "topic", "duration", "languages", "platforms", "scenes", "limit", "scene", "port", "retention", "clicks", "engagement", "followers", "visibility"].map((n) => [n, { type: "string" as const }])) }); } catch (e) { console.error((e as Error).message); process.exit(2); } })() as { values: Record<string, string | undefined>; positionals: string[] };
const list = (v?: string) => v?.split(",").map((x) => x.trim()).filter(Boolean);
const num = (v?: string) => (v === undefined ? undefined : Number(v.replace(",", ".")));
const need = (v: string | undefined, name: string) => v ?? (() => { throw new UsageError(`Missing: ${name}\n\n${HELP}`); })();

async function primary() {
  if (!command || command === "help") return console.log(HELP);
  const f = await import("./core/factory.ts"), n = await import("./learning/score.ts"), l = await import("./learning/lessons.ts");
  const show = async (id: string) => {
    const v = await f.getVideo(id);
    console.log(`\n${v.id}\nFolder: ${v.folder}\n${v.steps.map((e) => `  ${{ done: "[ok]", running: "[..]", waiting: "[??]", error: "[!!]", pending: "[  ]" }[e.state]} ${e.step}${e.detail ? `: ${e.detail}` : ""}`).join("\n")}\nSpent: US$ ${v.spent_usd.toFixed(2)} of ${v.request.limit_usd.toFixed(2)}`);
    if (v.forecast?.paidCount) console.log(`Paid scenes to generate: ${v.forecast.paidCount}, about US$ ${v.forecast.usd.toFixed(2)}${v.forecast.unknown ? `, plus ${v.forecast.unknown} with no price known in advance` : ""}`);
    if (v.status === "waiting") console.log(`\nCheck it and answer:\n  factory approve ${id}\n  factory redo ${id} ${v.step === "preview" ? "scenes" : v.step} "what to change"`);
  };
  const proceed = async (id: string) => { console.log(id); try { await f.advance(id, (m) => console.log(`  ${m}`)); } finally { await show(id); } };
  switch (command) {
    case "create": {
      let p: unknown;
      if (a[0]) { try { p = JSON.parse(fs.readFileSync(a[0], "utf8")); } catch (e) { throw new UsageError(`Couldn't read ${a[0]}: ${(e as Error).message}`); } }
      else p = Object.fromEntries(Object.entries({ channel: o.channel, topic: o.topic, duration: num(o.duration), languages: list(o.languages), platforms: list(o.platforms), scenes: o.scenes, limit_usd: num(o.limit) }).filter(([, v]) => v !== undefined));
      return proceed(f.create(p));
    }
    case "channels": { const g = (await import("./core/registry.ts")).listGroups().filter((x) => !x.archived); return console.log(g.map((x) => `${x.name}\n${x.channels.filter((c) => !c.archived).map((c) => `  ${c.id}  ${c.name} (${c.languages.join(", ")}; ${c.platforms.join(", ")})`).join("\n") || "  no channels"}`).join("\n") || "No groups yet."); }
    case "register": {
      let g: unknown;
      try { g = JSON.parse(fs.readFileSync(need(a[0], "group file"), "utf8")); } catch (e) { throw e instanceof UsageError ? e : new UsageError(`Couldn't read ${a[0]}: ${(e as Error).message}`); }
      if (typeof g !== "object" || !g || Array.isArray(g)) throw new UsageError("The file must contain a group.");
      (await import("./core/registry.ts")).createGroup(g as Record<string, unknown>); return console.log("Group registered. See it with: factory channels");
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
    case "serve": { const port = num(o.port) ?? 4600, s = (await import("./api/server.ts")).createApi(); s.on("error", (e) => { console.error(e.message); process.exit(1); }); return void s.listen(port, "127.0.0.1", () => console.log(`Factory open at http://127.0.0.1:${port}`)); }
    default: throw new UsageError(`Command "${command}" doesn't exist.\n\n${HELP}`);
  }
}
primary().catch((e) => { console.error(`\n${e instanceof UsageError || !process.env.FACTORY_DETAILS ? (e as Error).message : (e as Error).stack}`); process.exitCode = 1; });
