import type { Format } from "../core/types.ts";
export interface Platform { name: string; format: Format; burnedCaptions: boolean; title: number; description: number; notices: string[] }
/** Automatic upload will go here later; for now, each platform gets a ready package. */
export const platforms: Record<string, Platform> = {
  youtube: { name: "YouTube", format: "16:9", burnedCaptions: false, title: 100, description: 5000, notices: ["Upload the .srt file as captions.", "Say whether the content is made for kids.", "Disclose the use of AI when a scene looks real."] },
  tiktok: { name: "TikTok", format: "9:16", burnedCaptions: true, title: 90, description: 2200, notices: ["Turn on the AI-generated content label when it applies."] },
  instagram: { name: "Instagram", format: "9:16", burnedCaptions: true, title: 90, description: 2200, notices: ["Turn on the AI-generated content label when it applies."] },
};
