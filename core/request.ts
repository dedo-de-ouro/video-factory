import fs from "node:fs";
import path from "node:path";
import { platforms } from "../platforms/index.ts";
import { providers } from "../providers/index.ts";
import { asRequest, general, PACES, PAUSES, ROLES, VISIBILITIES } from "./flow.ts";
import { getChannel, styleOf } from "./registry.ts";
import { ROOT, languages } from "./config.ts";
import { UsageError, type Format, type VideoRequest, type Gate } from "./types.ts";

const DEFAULTS: Omit<VideoRequest, "channel" | "topic"> = {
  duration: 90, languages: ["pt-BR"], platforms: ["youtube"], scenes: "code",
  providers: { script: "claude-code", scenes: "claude-code", translation: "claude-code", review: "claude-code", voice: "edge", image: "openrouter/google/gemini-nano-banana-3", video: "openrouter/google/veo-3.1-lite" },
  approve: ["script", "preview", "publishing"], limit_usd: 0, min_score: 75, music: null, style: "", notes: {}, voices: {}, pace: "normal", pause: "normal", visibility: "", wait: "",
};
const GATES: Gate[] = ["script", "preview", "publishing"];
const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Fills the request with the general choices and the channel's defaults and points out all errors at once. */
export function prepareRequest(input: unknown, allowArchived = false): VideoRequest {
  if (!object(input)) throw new UsageError("The request must be an object with channel and topic.");
  const errors: string[] = [];
  const known = ["channel", "topic", ...Object.keys(DEFAULTS)];
  for (const k of Object.keys(input)) if (!known.includes(k)) errors.push(`Unknown field: ${k}. Use: ${known.join(", ")}`);
  const channel = getChannel(String(input.channel ?? ""), allowArchived);
  if (input.providers !== undefined && !object(input.providers)) errors.push("providers must be an object.");
  const usual = general(), chosen = asRequest(usual);
  const p = { ...DEFAULTS, ...chosen, ...channel.fallback, style: usual.style && !styleOf(usual.style)?.archived ? usual.style : channel.style, ...input, providers: { ...DEFAULTS.providers, ...chosen.providers, ...(object(input.providers) ? input.providers : {}) } } as VideoRequest;

  if (typeof p.topic !== "string" || p.topic.trim().length < 3 || p.topic.length > 500) errors.push("topic must have between 3 and 500 characters.");
  if (typeof p.duration !== "number" || !(p.duration >= 5 && p.duration <= 1200)) errors.push("duration must be between 5 and 1200 seconds.");
  if (typeof p.limit_usd !== "number" || !(p.limit_usd >= 0 && p.limit_usd <= 1000)) errors.push("limit_usd must be between 0 and 1000.");
  if (typeof p.min_score !== "number" || !(p.min_score >= 0 && p.min_score <= 100)) errors.push("min_score must be between 0 and 100.");
  if (!["auto", "code", "satellite", "image", "video", "stock"].includes(p.scenes)) errors.push("scenes accepts: auto, code, satellite, image, video, stock.");
  const list = (name: string, value: unknown, allowed: string[], allowEmpty = false) => {
    if (!Array.isArray(value) || (!allowEmpty && !value.length)) return void errors.push(`${name} must be a list.`);
    const outside = value.filter((v) => !allowed.includes(v));
    if (outside.length) errors.push(`${name} doesn't accept ${outside.join(", ")}. Options: ${allowed.join(", ")}`);
    if (new Set(value).size !== value.length) errors.push(`${name} has repeated items.`);
  };
  list("languages", p.languages, Object.keys(languages()));
  list("platforms", p.platforms, Object.keys(platforms));
  list("approve", p.approve, GATES, true);
  if (!object(p.notes) || Object.entries(p.notes).some(([k, v]) => !ROLES.includes(k as never) || typeof v !== "string" || v.length > 4000)) errors.push(`notes accepts a text of up to 4000 characters for: ${ROLES.join(", ")}.`);
  if (!object(p.voices) || Object.entries(p.voices).some(([k, v]) => !Object.hasOwn(languages()[k]?.voices ?? {}, String(v)))) errors.push("voices must have a voice from languages.json for each language.");
  if (!Object.hasOwn(PACES, String(p.pace)) || !Object.hasOwn(PAUSES, String(p.pause))) errors.push("pace accepts slow, normal or fast, and pause accepts short, normal or long.");
  if (!VISIBILITIES.includes(p.visibility as string)) errors.push("visibility must be empty, private, unlisted, public or none.");
  if (!["", "hour", "day", "ask"].includes(p.wait as string)) errors.push("wait must be empty, hour, day or ask.");
  for (const [role, name] of Object.entries(p.providers)) {
    const kind = role === "voice" || role === "image" || role === "video" ? role : "text";
    if (!(role in DEFAULTS.providers)) errors.push(`providers has no role called ${role}.`);
    else if (typeof name !== "string" || !/^[\w.:/#-]+$/.test(name)) errors.push(`Invalid provider in ${role}.`);
    else if (!providers[kind][name.split("/")[0]]) errors.push(`${name.split("/")[0]} doesn't support ${role}. Options: ${Object.keys(providers[kind]).join(", ")}`);
  }
  if (p.music !== null && (typeof p.music !== "string" || path.basename(p.music) !== p.music || !fs.existsSync(path.join(ROOT, "music", p.music)))) errors.push("music must be the name of a file in the music/ folder.");
  // The choice is kept in the request, so changing the channel later doesn't change this video.
  const style = typeof p.style === "string" && p.style ? styleOf(p.style) : null;
  if (typeof p.style !== "string" || (p.style && (!style || (style.archived && !allowArchived && input.style)))) errors.push(`Style "${String(p.style)}" ${style ? "is archived" : "doesn't exist"}.`);
  if (errors.length) throw new UsageError(errors.join("\n"));
  // Sensitive channels require a person, even if the request says otherwise.
  p.approve = GATES.filter((x) => p.approve.includes(x) || channel.alwaysApprove.includes(x));
  p.topic = p.topic.trim();
  return p;
}

export const formatsOf = (p: VideoRequest): Format[] => [...new Set(p.platforms.map((d) => platforms[d].format))];
