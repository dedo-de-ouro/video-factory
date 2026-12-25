import { instagram, tiktok } from "./buffer.ts";
import type { Publisher } from "./types.ts";
import { youtube } from "./youtube.ts";
/** Platforms the factory can publish to by itself. The others get files ready to upload by hand. */
export const publishers: Record<string, Publisher> = { youtube, tiktok, instagram };
