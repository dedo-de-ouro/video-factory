export type Format = "16:9" | "9:16";
export type Origin = "code" | "image" | "video" | "stock" | "satellite" | "museum";
/** Where a people lived. The names are texts of the scene, found by key, so that they can be translated. Points are [longitude, latitude]. */
export interface Place { countries: string[]; region: [number, number][]; rivers: Spot[]; cities: Spot[] }
export interface Spot { key: string; lat: number; lon: number }
export type Gate = "script" | "preview" | "publishing";

/** What the person asks for. The screen, the terminal and the API all create this same object. */
export interface VideoRequest {
  channel: string;
  topic: string;
  /** Desired video length in seconds. */
  duration: number;
  languages: string[];
  platforms: string[];
  /** Where the scenes come from. "auto" lets the script choose scene by scene. "satellite" opens with the trip from space and mixes real museum objects with animation. */
  scenes: "auto" | Origin;
  providers: { script: string; scenes: string; translation: string; review: string; voice: string; image: string; video: string };
  /** Where the process stops and waits for a person. */
  approve: Gate[];
  /** Spending allowed for this video. Zero blocks any paid use. */
  limit_usd: number;
  /** Minimum score to publish without human approval. */
  min_score: number;
  music: string | null;
  /** Drawing style. Empty follows the look written in the channel or group. */
  style: string;
}

export interface Scene {
  id: string;
  line: string;
  visual: string;
  origin: Origin;
  /** Texts shown on screen, kept apart so they can be translated. */
  screen: Record<string, string>;
  /** Only in "satellite" scenes. */
  place?: Place;
  /** Accession number of the museum object. Only in "museum" scenes. */
  piece?: string;
}

export interface Script {
  title: string;
  description: string;
  tags: string[];
  scenes: Scene[];
  sources: { claim: string; url: string }[];
}

export interface Caption { start: number; end: number; text: string }
export interface Timings {
  language: string;
  duration: number;
  scenes: { id: string; start: number; end: number }[];
  captions: Caption[];
}

/** Category with the style its channels have in common. */
export interface Group { id: string; name: string; tone: string; visual: string; colors: string[]; rules: string[]; alwaysApprove: Gate[]; archived: boolean }
/** Empty tone and visual inherit from the group; the channel's rules add to the group's. */
export interface Channel { id: string; group: string; name: string; languages: string[]; platforms: string[]; tone: string; visual: string; rules: string[]; style: string; character: string; archived: boolean }
/** The channel already merged with its group, as video creation uses it. */
export interface ReadyChannel { name: string; group: string; tone: string; style: string; visual: string; guide: string; character: string; colors: string[]; rules: string[]; alwaysApprove: Gate[]; fallback: { languages: string[]; platforms: string[] } }
/** A way of drawing the scenes. Without colors of its own, it uses the group's. */
export interface Style { id: string; name: string; visual: string; guide: string; colors: string[]; credit: string; archived: boolean }
export interface Language { name: string; voice: string; speed: string }

/** An error the person can fix. The message says how. */
export class UsageError extends Error {}
