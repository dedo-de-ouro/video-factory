// Free Edge voice. Check Microsoft's terms before using it in a commercial video.
import fs from "node:fs";
import path from "node:path";
import { ROOT, languages } from "../core/config.ts";
import { execute } from "../core/process.ts";
import { UsageError } from "../core/types.ts";
import type { Word, Voice } from "./types.ts";

/** Only the Python prepared for the factory counts: the system one may lack edge-tts or be just a Windows store shortcut. */
function python() {
  const options = [process.env.FACTORY_PYTHON, path.join(ROOT, ".venv/Scripts/python.exe"), path.join(ROOT, ".venv/bin/python")];
  return options.find((p) => p && fs.existsSync(p));
}
export const edge: Voice = {
  isPaid: false,
  ready: () => (python() ? null : "Create the .venv folder with edge-tts, as the README explains."),
  async speak({ text, language, voice, speed, output }) {
    const py = python();
    if (!py) throw new UsageError("The Edge voice isn't installed. Create the .venv folder, as the README explains, or set FACTORY_PYTHON.");
    const r = await execute(py, [path.join(ROOT, "providers/edge.py")], { input: JSON.stringify({ text, voice: voice || languages()[language].voice, speed, output }), timeoutMs: 120_000 });
    return { usd: 0, words: JSON.parse(r.output) as Word[] };
  },
};
