import fs from "node:fs";
import path from "node:path";
import type { Language } from "./types.ts";

export const ROOT = path.resolve(import.meta.dirname, "..");
if (fs.existsSync(path.join(ROOT, ".env"))) process.loadEnvFile(path.join(ROOT, ".env"));

/** Everything private (database, videos, scores) lives here, outside Git. */
export const dataFolder = () => process.env.FACTORY_DATA || path.join(ROOT, "data");
export const videoFolder = (id: string) => path.join(dataFolder(), "videos", id);

export const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, "utf8")) as T;
export function save(file: string, content: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Writes next to it and swaps: a crash halfway doesn't leave half a file.
  const createdId = `${file}.new`;
  fs.writeFileSync(createdId, typeof content === "string" ? content : JSON.stringify(content, null, 2));
  fs.renameSync(createdId, file);
}

export const languages = (): Record<string, Language> => readJson(path.join(ROOT, "languages.json"));
