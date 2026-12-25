export type Format = "16:9" | "9:16";
export type Origin = "code" | "image" | "video" | "stock" | "satellite" | "museum";
/** Where a people lived. The names are texts of the scene, found by key, so that they can be translated. Points are [longitude, latitude]. */
export interface Place { countries: string[]; region: [number, number][]; rivers: Spot[]; cities: Spot[] }
/** Where the drawn globe stops in a scene, and what opens over it. Without countries, it shows the whole Earth. */
export interface GlobeStop { countries: string[]; lon: number; lat: number; pin: boolean; panel: "none" | "number" | "drawing" }
export interface Spot { key: string; lat: number; lon: number }
export type Wait = "hour" | "day" | "ask";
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
  /** What the person wants from the AI in each step. Videos made before this don't have it, nor what comes below. */
  notes?: { script?: string; translation?: string; scenes?: string; review?: string };
  /** The narrator chosen for a language. Without one, the language's usual voice. */
  voices?: Record<string, string>;
  pace?: "slow" | "normal" | "fast";
  pause?: "short" | "normal" | "long";
  /** Who can watch when it is published by itself. Empty follows the channel's account; "none" publishes nowhere. */
  visibility?: string;
  /** What to do when the free AIs are crowded: wait one hour and pass the step to an AI of a plan, wait until it works, or ask the person. Empty stops with an error. */
  wait?: "" | Wait;
}

export interface Scene {
  id: string;
  line: string;
  visual: string;
  origin: Origin;
  /** Texts shown on screen, kept apart so they can be translated. */
  screen: Record<string, string>;
  /** Only in "satellite" scenes. */
  /** What the opening shows over the globe, before the camera arrives. */ object?: string;
  place?: Place;
  /** Only in the "code" scenes of a style with the globe. */
  globe?: GlobeStop;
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
export interface ReadyChannel { name: string; group: string; tone: string; style: string; visual: string; guide: string; handwritten: boolean; globe: boolean; character: string; colors: string[]; rules: string[]; alwaysApprove: Gate[]; fallback: { languages: string[]; platforms: string[] } }
/** A way of drawing the scenes. Without colors of its own, it uses the group's. */
export interface Style { id: string; name: string; visual: string; guide: string; colors: string[]; credit: string; /** Lettering by hand, with the words in the drawing instead of captions. */ handwritten?: boolean; /** The factory's globe runs under the scenes, which only draw panels. */ globe?: boolean; archived: boolean }
/** "voices" are the free ones to choose from, with who speaks. */
export interface Language { name: string; voice: string; speed: string; voices: Record<string, "male" | "female"> }

/** An error the person can fix. The message says how. */
export class UsageError extends Error {}
/** The AI has no room now, and nothing was charged. "until" is when it comes back, in milliseconds, when that is known. */
export class Busy extends UsageError {
  until: number | null;
  constructor(message: string, until: number | null = null) { super(message); this.until = until; }
}
/** The AI plan is full. The work can go on after "until", in milliseconds. */
export class PlanLimit extends Error {
  until: number;
  constructor(message: string, until: number) { super(message); this.until = until; }
}
