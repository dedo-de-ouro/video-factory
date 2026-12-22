import type { Format } from "../core/types.ts";
export interface Platform { name: string; format: Format; burnedCaptions: boolean; title: number; description: number; notices: string[] }
/** Every platform gets a ready package. The ones in publishers.ts can also be published to from here. */
export const platforms: Record<string, Platform> = {
  youtube: { name: "YouTube", format: "16:9", burnedCaptions: false, title: 100, description: 5000, notices: ["Upload the .srt file as captions.", "Say whether the content is made for kids.", "Disclose the use of AI when a scene looks real."] },
  tiktok: { name: "TikTok", format: "9:16", burnedCaptions: true, title: 90, description: 2200, notices: ["Turn on the AI-generated content label when it applies."] },
  instagram: { name: "Instagram", format: "9:16", burnedCaptions: true, title: 90, description: 2200, notices: ["Turn on the AI-generated content label when it applies."] },
};
