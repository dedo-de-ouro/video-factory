// To add a provider: create a file with the same shape and register it here.
import { claudeCode, codex } from "./agents.ts";
import { edge } from "./edge.ts";
import * as openrouter from "./openrouter.ts";
import { pexels } from "./pexels.ts";
import type { Media, Text, Voice } from "./types.ts";

export const providers: { text: Record<string, Text>; voice: Record<string, Voice>; image: Record<string, Media>; video: Record<string, Media>; stock: Record<string, Media> } = {
  text: { "claude-code": claudeCode, codex, openrouter: openrouter.text },
  voice: { edge, openrouter: openrouter.voice },
  image: { openrouter: openrouter.image },
  video: { openrouter: openrouter.video },
  stock: { pexels },
};
/** "openrouter/google/veo-3.1" becomes provider "openrouter" and model "google/veo-3.1". */
export function separate(name: string) {
  const i = name.indexOf("/");
  return i < 0 ? { provider: name, model: undefined } : { provider: name.slice(0, i), model: name.slice(i + 1) };
}
