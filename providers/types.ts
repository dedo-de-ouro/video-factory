import type { Format } from "../core/types.ts";

/** Result with the real cost, when the provider reports it. */
export interface Cost { usd: number }
export interface TextRequest { system: string; message: string; model?: string; search?: boolean; images?: string[] }
/** `search` tells whether the request looks things up on the internet, which may be charged even with a free model. */
export interface Text { isPaid(model?: string, search?: boolean): boolean; ready(): string | null; generate(p: TextRequest): Promise<Cost & { text: string }> }

export interface Word { start: number; end: number; text: string }
export interface Voice { isPaid: boolean; ready(): string | null; speak(p: { text: string; language: string; voice?: string; speed: string; output: string }): Promise<Cost & { words?: Word[] }> }

export interface MediaRequest { description: string; format: Format; model: string; seconds: number; output: string }
export interface Media {
  ready(): string | null;
  /** Expected cost in dollars; null when it can't be known in advance. */
  estimate(p: Omit<MediaRequest, "output" | "description">): Promise<number | null>;
  generate(p: MediaRequest): Promise<Cost>;
}
