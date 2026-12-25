import fs from "node:fs";
import path from "node:path";
import { save, readJson } from "../core/config.ts";
import { Busy, UsageError, type Format } from "../core/types.ts";
import type { Job, Media, Text, TextRequest, Voice } from "./types.ts";

const origin = () => process.env.OPENROUTER_API_ORIGIN || "https://openrouter.ai";
const key = () => process.env.OPENROUTER_API_KEY || (() => { throw new UsageError("OPENROUTER_API_KEY is missing from the .env file"); })();
const ready = () => (process.env.OPENROUTER_API_KEY ? null : "OPENROUTER_API_KEY is missing from the .env file");

/** The free requests of the day come back at midnight UTC. */
const tomorrow = () => new Date().setUTCHours(24, 0, 0, 0);
/** What went wrong, without the wrapping OpenRouter puts around it. */
function reason(text: string) {
  try { const { error: e } = JSON.parse(text) as { error?: { message?: string; metadata?: { raw?: unknown } } }; return String(e?.metadata?.raw || e?.message || text); } catch { return text; }
}
async function call(route: string, body?: unknown, timeoutMs = 300_000): Promise<Response> {
  const url = route.startsWith("http") ? route : `${origin()}/api/v1${route}`;
  // The key may only go to OpenRouter itself, even if the reply points to another address.
  if (new URL(url).origin !== new URL(origin()).origin) throw new Error("OpenRouter pointed to an unexpected address.");
  const r = await fetch(url, { method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(timeoutMs), headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (r.ok) return r;
  const text = reason(await r.text()).slice(0, 400);
  if (r.status === 401) throw new UsageError("OpenRouter refused the key. Check OPENROUTER_API_KEY in .env");
  if (r.status === 402) throw new UsageError("No OpenRouter credit, or the key's limit was reached.");
  if (r.status === 429 && /per-day/.test(text)) throw new Busy("Today's free requests on OpenRouter are used up. They come back tomorrow. Until then, use another AI.", tomorrow());
  if (r.status === 429) throw new Busy("This model is crowded right now. Wait a few minutes and try again, or use Best free of the day, which switches models by itself.");
  if (r.status >= 500) throw new Busy(`OpenRouter ${r.status}: ${text}`);
  throw new Error(`OpenRouter ${r.status}: ${text}`);
}
const requireModel = (m?: string) => m || (() => { throw new UsageError('Enter the model, for example "openrouter/anthropic/claude-sonnet-5-6".'); })();

export interface FreeModel { id: string; name: string; drawing: number | null; intelligence: number | null; sees: boolean }
interface ListedModel { id: string; name: string; created?: number; architecture?: { input_modalities?: string[]; output_modalities?: string[] }; top_provider?: { max_completion_tokens?: number | null }; supported_parameters?: string[]; pricing?: { prompt?: string; completion?: string }; benchmarks?: { design_arena?: { category: string; elo: number }[]; artificial_analysis?: { intelligence_index?: number | null } } }
/** The free text models that can write a scene, best first. The scores are the ones OpenRouter publishes; a model nobody tested has none. */
export function pickFree(all: ListedModel[]): FreeModel[] {
  // "~" is another name for a model already on the list. Without "temperature", the model only calls tools and never writes.
  return all.filter((m) => m.id.endsWith(":free") && !m.id.startsWith("~") && m.architecture?.output_modalities?.join() === "text" && m.supported_parameters?.includes("temperature") && (m.top_provider?.max_completion_tokens ?? 16_000) >= 16_000)
    .map((m) => ({ id: m.id, name: m.name.replace(/\s*\(free\)\s*$/i, ""), drawing: m.benchmarks?.design_arena?.find((x) => x.category === "svg")?.elo ?? null, intelligence: m.benchmarks?.artificial_analysis?.intelligence_index ?? null, sees: Boolean(m.architecture?.input_modalities?.includes("image")) }))
    .sort((a, b) => (b.drawing ?? 0) - (a.drawing ?? 0) || (b.intelligence ?? 0) - (a.intelligence ?? 0) || a.name.localeCompare(b.name));
}
/** The best free ones for a job. Drawing goes by the drawing score; reviewing needs eyes; texts go by the intelligence score. One that failed the person's own test goes last. */
export function rankFree(models: FreeModel[], job: Job = "scenes", tried: Record<string, boolean> = {}): FreeModel[] {
  if (job === "scenes") return models;
  const by = (m: FreeModel) => [tried[m.id] === false ? 0 : 1, m.intelligence ?? 0, tried[m.id] ? 1 : 0, m.drawing ?? 0];
  return models.filter((m) => job !== "review" || m.sees).sort((a, b) => { const x = by(a), y = by(b), i = x.findIndex((n, k) => n !== y[k]); return i < 0 ? 0 : y[i] - x[i]; });
}
export interface PaidModel { id: string; name: string; sees: boolean; /** Dollars per million tokens, written and read by the AI. */ writes: number; reads: number; /** When it entered the list, in seconds since 1970. */ created: number }
export function pickPaid(all: ListedModel[]): PaidModel[] {
  return all.filter((m) => !m.id.startsWith("~") && Number(m.pricing?.completion) > 0 && m.architecture?.output_modalities?.join() === "text" && (m.top_provider?.max_completion_tokens ?? 16_000) >= 16_000)
    .map((m) => ({ id: m.id, name: m.name, sees: Boolean(m.architecture?.input_modalities?.includes("image")), writes: Number(m.pricing!.completion) * 1e6, reads: Number(m.pricing!.prompt) * 1e6, created: m.created ?? 0 })).sort((a, b) => a.name.localeCompare(b.name));
}
let freeList: { at: number; models: FreeModel[]; paid: PaidModel[] } | undefined;
/** The list changes often, so it is read again every hour, or at once when `fresh`. If reading fails, the previous list stays. */
export async function freeModels(fresh = false): Promise<{ at: number | null; models: FreeModel[]; paid: PaidModel[] }> {
  if (ready()) return { at: null, models: [], paid: [] };
  if (fresh || !freeList || Date.now() - freeList.at > 3_600_000) {
    const { data } = (await (await call("/models", undefined, 20_000)).json()) as { data: ListedModel[] };
    freeList = { at: Date.now(), models: pickFree(data), paid: pickPaid(data) };
  }
  return freeList;
}

export interface MediaModel { id: string; name: string; /** About how much one picture, or one short video, costs. */ usd: number; formats: Format[] }
interface ListedImage extends ListedModel { pricing?: { prompt?: string; completion?: string; image_output?: string } }
/** Models that make a picture from a text alone. The price is an estimate: the ones charged by picture count 4,175 tokens each, and the others use about 1,500. */
export function pickImages(all: ListedImage[]): MediaModel[] {
  return all.filter((m) => !/^openrouter\/|:|vector|panorama|edit|remove|upscale/.test(m.id) && m.architecture?.input_modalities?.includes("text") && Number(m.pricing?.image_output) > 0)
    .map((m) => ({ id: m.id, name: m.name, usd: Number(m.pricing!.image_output) * (Number(m.pricing!.prompt) ? 1500 : 4175), formats: ["16:9", "9:16"] as Format[] })).sort((a, b) => a.usd - b.usd);
}
/** Models that make a video from a text alone, at 720p, with a price known in advance. */
export function pickVideos(all: VideoModel[], seconds: number): MediaModel[] {
  return all.flatMap((m) => {
    const price = pricePerSecond(m.pricing_skus), formats = (["16:9", "9:16"] as Format[]).filter((f) => m.supported_aspect_ratios?.includes(f));
    return price === null || !formats.length || !m.supported_durations || !m.supported_resolutions?.includes("720p") || m.required_input_modalities?.some((x) => x !== "text") ? [] : [{ id: m.id, name: m.name ?? m.id, usd: price * acceptedDuration(m.supported_durations, seconds), formats }];
  }).sort((a, b) => a.usd - b.usd);
}
let mediaList: { at: number; image: MediaModel[]; video: MediaModel[] } | undefined;
export async function mediaModels(seconds: number) {
  if (ready()) return { image: [], video: [] };
  if (!mediaList || Date.now() - mediaList.at > 3_600_000) {
    const list = async <T>(route: string) => ((await (await call(route, undefined, 20_000)).json()) as { data: T[] }).data;
    const [images, videos] = await Promise.all([list<ListedImage>("/models?output_modalities=image"), list<VideoModel>("/videos/models")]);
    mediaList = { at: Date.now(), image: pickImages(images), video: pickVideos(videos, seconds) };
  }
  return mediaList;
}

/** The free requests of today, as OpenRouter counts them. Null when it doesn't say. */
export async function freeToday(): Promise<{ used: number; limit: number; resets: number } | null> {
  if (ready()) return null;
  const x = ((await (await call("/key", undefined, 20_000)).json()) as { data?: { free_model_daily_requests?: { used?: number; limit?: number } } }).data?.free_model_daily_requests;
  return typeof x?.used === "number" && typeof x.limit === "number" ? { used: x.used, limit: x.limit, resets: tomorrow() } : null;
}

export const text: Text = {
  // OpenRouter charges for web search even when the model is free.
  isPaid: (m, search) => Boolean(search) || !m?.endsWith(":free"),
  ready,
  async generate(r) {
    if (r.model !== "best:free") for (let turn = 1; ; turn++) try { return await write(r); } catch (e) {
      if (!(e instanceof Busy) || e.until || turn === 3) throw e;
      await new Promise((ok) => setTimeout(ok, Number(process.env.FACTORY_WAIT_MS) || turn * 6000));
    }
    // The best one may be busy, so two others get a chance.
    const l = rankFree((await freeModels()).models, r.job, r.tried).filter((m) => !r.images?.length || m.sees).slice(0, 3); let last: unknown;
    if (!l.length) throw new UsageError("OpenRouter has no free model for this right now.");
    for (const m of l) try { return await write({ ...r, model: m.id }); } catch (e) { if (e instanceof UsageError && (!(e instanceof Busy) || e.until)) throw e; if (!(last instanceof Busy)) last = e; }
    throw last;
  },
};
async function write({ system, message, model, search, images = [] }: TextRequest) {
  const pictures = images.map((a) => ({ type: "image_url", image_url: { url: `data:image/${path.extname(a).slice(1).replace("jpg", "jpeg")};base64,${fs.readFileSync(a, "base64")}` } }));
  const j = await (await call("/chat/completions", {
    model: requireModel(model), messages: [{ role: "system", content: system }, { role: "user", content: pictures.length ? [{ type: "text", text: message }, ...pictures] : message }],
    ...(search ? { plugins: [{ id: "web" }] } : {}), usage: { include: true },
  }, 900_000)).json() as { choices?: { message?: { content?: string } }[]; usage?: { cost?: number } };
  const t = j.choices?.[0]?.message?.content;
  if (!t) throw new Error("OpenRouter returned an empty reply.");
  return { text: t, usd: j.usage?.cost ?? 0 };
}

export const voice: Voice = {
  isPaid: true, ready,
  async speak({ text: t, voice: v, output }) {
    // Here the voice comes as "author/model#voice-name".
    const [model, name] = requireModel(v).split("#");
    const r = await call("/audio/speech", { model: model, input: t, ...(name ? { voice: name } : {}), response_format: "mp3" });
    fs.writeFileSync(output, Buffer.from(await r.arrayBuffer()));
    const id = r.headers.get("x-generation-id");
    let usd = 0;
    if (id) try { usd = ((await (await call(`/generation?id=${encodeURIComponent(id)}`)).json()) as { data?: { total_cost?: number } }).data?.total_cost ?? 0; } catch { /* the cost may take a while to show up */ }
    return { usd };
  },
};

export const image: Media = {
  ready,
  estimate: async () => null,
  async generate({ description, format, model, output }) {
    const j = await (await call("/images", { model: requireModel(model), prompt: description, aspect_ratio: format, n: 1, response_format: "b64_json" })).json() as { data?: { b64_json?: string }[]; usage?: { cost?: number } };
    const b = j.data?.[0]?.b64_json;
    if (!b) throw new Error("OpenRouter didn't return the image.");
    fs.writeFileSync(output, Buffer.from(b, "base64"));
    return { usd: j.usage?.cost ?? 0 };
  },
};

interface VideoModel { id: string; name?: string; supported_durations: number[] | null; pricing_skus?: Record<string, string>; supported_aspect_ratios?: string[] | null; supported_resolutions?: string[] | null; required_input_modalities?: string[] | null }
let catalog: Promise<VideoModel[]> | undefined;
async function videoModel(id: string) {
  // The catalog is public; it doesn't need the key.
  catalog ??= fetch(`${origin()}/api/v1/videos/models`, { signal: AbortSignal.timeout(30_000) }).then(async (r) => { if (!r.ok) throw new Error(`Video catalog unavailable (${r.status})`); return ((await r.json()) as { data: VideoModel[] }).data; }).catch((e) => { catalog = undefined; throw e; });
  const m = (await catalog).find((x) => x.id === id);
  if (!m) throw new UsageError(`OpenRouter doesn't have the video model "${id}".`);
  return m;
}
/** Shortest accepted duration that covers the request; if none does, the longest. */
export function acceptedDuration(accepted: number[] | null, seconds: number) {
  const ord = (accepted ?? []).filter((d) => d > 0).sort((a, b) => a - b);
  return ord.length ? ord.find((d) => d >= seconds) ?? ord.at(-1)! : Math.ceil(seconds);
}
/** Price per second at 720p without sound. Null when it isn't charged per second. */
export function pricePerSecond(skus: Record<string, string> = {}): number | null {
  for (const k of ["duration_seconds_without_audio_720p", "duration_seconds_720p", "video_output_seconds_720p", "duration_seconds_without_audio", "duration_seconds_with_audio_720p", "duration_seconds"]) if (skus[k]) return Number(skus[k]);
  for (const k of ["cents_per_video_output_second_720p", "cents_per_second_output_720p", "cents_per_second_output"]) if (skus[k]) return Number(skus[k]) / 100;
  return null;
}
export const video: Media = {
  ready,
  async estimate({ model, seconds }) {
    const m = await videoModel(requireModel(model)), price = pricePerSecond(m.pricing_skus);
    return price === null ? null : price * acceptedDuration(m.supported_durations, seconds);
  },
  async generate({ description, format, model, seconds, output }) {
    const m = await videoModel(requireModel(model)), receipt = `${output}.job.json`;
    // The receipt keeps the job already paid for: if the factory crashes, it resumes instead of paying again.
    if (!fs.existsSync(receipt)) {
      const j = await (await call("/videos", { model: m.id, prompt: description, duration: acceptedDuration(m.supported_durations, seconds), resolution: "720p", aspect_ratio: format, generate_audio: false })).json() as { polling_url?: string };
      if (!j.polling_url) throw new Error("OpenRouter didn't start the video job.");
      save(receipt, { polling_url: j.polling_url });
    }
    const { polling_url } = readJson<{ polling_url: string }>(receipt), limit = Date.now() + 30 * 60_000;
    for (;;) {
      const s = await (await call(polling_url)).json() as { status: string; unsigned_urls?: string[]; error?: string; usage?: { cost?: number } };
      if (s.status === "completed" && s.unsigned_urls?.[0]) {
        fs.writeFileSync(output, Buffer.from(await (await call(s.unsigned_urls[0])).arrayBuffer()));
        fs.rmSync(receipt);
        return { usd: s.usage?.cost ?? 0 };
      }
      if (["failed", "cancelled", "expired"].includes(s.status)) { fs.rmSync(receipt); throw new Error(`The AI video wasn't generated (${s.status}): ${s.error ?? "no details"}`); }
      if (Date.now() > limit) throw new Error("The AI video isn't ready yet. Run it again to keep waiting, without paying twice.");
      await new Promise((r) => setTimeout(r, Number(process.env.FACTORY_WAIT_MS) || 15_000));
    }
  },
};
