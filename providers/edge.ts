// Free Edge voice. Check Microsoft's terms before using it in a commercial video.
import fs from "node:fs";
import path from "node:path";
import { ROOT, languages } from "../core/config.ts";
import { execute } from "../core/process.ts";
import { UsageError } from "../core/types.ts";
import type { Word, Voice } from "./types.ts";

/** Only the Python prepared for the factory counts: the system one may lack edge-tts or be just a Windows store shortcut. */
export function python() {
  const options = [process.env.FACTORY_PYTHON, path.join(ROOT, ".venv/Scripts/python.exe"), path.join(ROOT, ".venv/bin/python")];
  return options.find((p) => p && fs.existsSync(p));
}
export const edge: Voice = {
  isPaid: false,
  ready: () => (python() ? null : "Run: npm run setup"),
  async speak({ text, language, voice, speed, output }) {
    const py = python();
    if (!py) throw new UsageError("The Edge voice isn't installed. Run: npm run setup");
    // The service is free and sometimes drops a request. Trying again solves most of them.
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await execute(py, [path.join(ROOT, "providers/edge.py")], { input: JSON.stringify({ text, voice: voice || languages()[language].voice, speed, output }), timeoutMs: 120_000 });
        return { usd: 0, words: JSON.parse(r.output) as Word[] };
      } catch (e) {
        if (attempt === 3) throw new Error(`The free Edge voice didn't answer after 3 tries. This is usually temporary: wait a few minutes and try again. Detail: ${(e as Error).message.trim().split("\n").at(-1)!.slice(0, 200)}`);
        await new Promise((r) => setTimeout(r, Number(process.env.FACTORY_WAIT_MS ?? 3000) * attempt));
      }
    }
  },
};
