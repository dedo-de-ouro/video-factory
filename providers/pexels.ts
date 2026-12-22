import fs from "node:fs";
import { UsageError } from "../core/types.ts";
import type { Media } from "./types.ts";

/** Free clips from Pexels. */
export const pexels: Media = {
  ready: () => (process.env.PEXELS_API_KEY ? null : "PEXELS_API_KEY is missing from the .env file"),
  estimate: async () => 0,
  async generate({ description, format, seconds, output }) {
    const key = process.env.PEXELS_API_KEY;
    if (!key) throw new UsageError("PEXELS_API_KEY is missing from the .env file");
    const q = new URLSearchParams({ query: description, orientation: format === "9:16" ? "portrait" : "landscape", per_page: "10" });
    const r = await fetch(`https://api.pexels.com/videos/search?${q}`, { headers: { Authorization: key }, signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`Pexels ${r.status}`);
    const { videos } = await r.json() as { videos: { duration: number; video_files: { link: string; width: number; height: number; file_type: string }[] }[] };
    const v = videos.find((x) => x.duration >= seconds) ?? videos[0];
    const f = v?.video_files.filter((x) => x.file_type === "video/mp4" && Math.min(x.width, x.height) >= 720).sort((a, b) => a.width * a.height - b.width * b.height)[0];
    if (!f) throw new Error(`Pexels has no clip for "${description}".`);
    const host = new URL(f.link).hostname;
    if (host !== "pexels.com" && !host.endsWith(".pexels.com")) throw new Error("Pexels pointed to an unexpected address.");
    const a = await fetch(f.link, { signal: AbortSignal.timeout(180_000) });
    if (!a.ok) throw new Error(`Pexels ${a.status} while downloading the clip`);
    fs.writeFileSync(output, Buffer.from(await a.arrayBuffer()));
    return { usd: 0 };
  },
};
