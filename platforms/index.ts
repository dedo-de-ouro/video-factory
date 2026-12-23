import type { Format } from "../core/types.ts";
/** account: the platform whose connected account it uses, when it isn't its own. */
export interface Platform { name: string; account?: string; format: Format; burnedCaptions: boolean; title: number; description: number; notices: string[] }
/** Every platform gets a ready package. The ones in publishers.ts can also be published to from here. */
export const platforms: Record<string, Platform> = {
  youtube: { name: "YouTube", format: "16:9", burnedCaptions: false, title: 100, description: 5000, notices: ["Upload the .srt file as captions.", "Say whether the content is made for kids.", "Disclose the use of AI when a scene looks real."] },
  shorts: { name: "YouTube Shorts", account: "youtube", format: "9:16", burnedCaptions: true, title: 100, description: 5000, notices: ["YouTube shows it as a Short when it has up to 3 minutes.", "Say whether the content is made for kids.", "Disclose the use of AI when a scene looks real."] },
  tiktok: { name: "TikTok", format: "9:16", burnedCaptions: true, title: 90, description: 2200, notices: ["Turn on the AI-generated content label when it applies."] },
  instagram: { name: "Instagram", format: "9:16", burnedCaptions: true, title: 90, description: 2200, notices: ["Turn on the AI-generated content label when it applies."] },
};
/** YouTube and YouTube Shorts go to the same account, connected once. */
export const accountOf = (platform: string) => (Object.hasOwn(platforms, platform) && platforms[platform].account) || platform;
/** Platforms that take the same file a finished video already has: same format, same captions in the picture. */
export const alsoFits = (used: string[]) => Object.keys(platforms).filter((d) => {
  const same = used.filter((x) => platforms[x].format === platforms[d].format);
  return !used.includes(d) && same.length > 0 && same.some((x) => platforms[x].burnedCaptions) === platforms[d].burnedCaptions;
});
