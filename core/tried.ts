// How each free model did in the person's own tests of text. It helps to choose the best free one for texts.
import fs from "node:fs";
import path from "node:path";
import { dataFolder, readJson, save } from "./config.ts";

const file = () => path.join(dataFolder(), "tests", "tried.json");
export const triedModels = (): Record<string, boolean> => { try { return fs.existsSync(file()) ? readJson(file()) : {}; } catch { return {}; } };
export const recordTry = (model: string, good: boolean) => save(file(), { ...triedModels(), [model]: good });
