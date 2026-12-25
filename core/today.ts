// The finished videos that still have something to do: a date to wait for, or a platform where the person posts by hand.
import { accountOf } from "../platforms/index.ts";
import { rhythmOf, slotOf } from "./calendar.ts";
import { listVideos, readRequest } from "./factory.ts";
import { handPosts, listPosts } from "./publish.ts";
import { listGroups } from "./registry.ts";

/** "hand" is posted by the person; "auto" goes by itself. "at" is when a sent video opens to everyone. */
interface Going { platform: string; language: string; way: "hand" | "auto"; done: boolean; state: string | null; visibility: string | null; at: string | null; url: string | null; detail: string | null }
export function agenda(clock = Date.now()) {
  const items = listVideos().filter((v) => v.status === "ready").flatMap((v) => {
    const p = readRequest(v.id), sent = listPosts(v.id, p, v.active), byHand = handPosts(v.id), slot = slotOf(v.id);
    const posts: Going[] = p.platforms.flatMap((platform) => p.languages.map((language) => {
      const x = sent.find((s) => s.platform === platform && s.language === language), marked = byHand.some((h) => h.platform === platform && h.language === language);
      return { platform, language, way: x?.configured && !marked ? "auto" : "hand", done: marked || x?.state === "done", state: x?.state ?? null, visibility: x?.visibility ?? null, at: x?.at ?? null, url: x?.url ?? null, detail: x?.detail ?? null };
    }));
    const open = posts.some((x) => !x.done || (x.at && Date.parse(x.at) > clock)) || (slot && Date.parse(slot) > clock);
    return open ? [{ id: v.id, title: v.title ?? v.topic, channel: v.channel, channelId: p.channel, slot, active: v.active, posts }] : [];
  }).sort((a, b) => (a.slot ?? "9").localeCompare(b.slot ?? "9"));
  const used = new Set(listVideos().map((v) => readRequest(v.id).channel));
  const rhythms = listGroups().filter((g) => !g.archived).flatMap((g) => g.channels.filter((c) => !c.archived).map((c) => ({ channel: c.id, name: c.name, automatic: c.platforms.filter((d) => accountOf(d) === "youtube"), ...rhythmOf(c.id) }))).filter((r) => r.on || used.has(r.channel));
  return { items, rhythms };
}
