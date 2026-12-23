// What this computer needs before the first video, and how to get it. It never installs a program: it only prepares the voice, inside .venv.
import fs from "node:fs";
import path from "node:path";
import { signInProblem } from "../providers/agents.ts";
import { python } from "../providers/edge.ts";
import { providers, separate } from "../providers/index.ts";
import { ROOT } from "./config.ts";
import { execute, ffmpeg, findChrome, findProgram } from "./process.ts";
import { UsageError, type VideoRequest } from "./types.ts";

export interface Check { name: string; problem: string | null; command?: string; link?: string }
type Install = Partial<Record<NodeJS.Platform, string>>;
const INSTALL: Record<"ffmpeg" | "chrome" | "python" | "claude", Install> = {
  ffmpeg: { win32: "winget install Gyan.FFmpeg", darwin: "brew install ffmpeg", linux: "sudo apt install ffmpeg" },
  chrome: { win32: "winget install Google.Chrome", darwin: "brew install --cask google-chrome" },
  python: { win32: "winget install Python.Python.3.13", darwin: "brew install python", linux: "sudo apt install python3 python3-venv" },
  claude: { win32: "winget install Anthropic.ClaudeCode", darwin: "brew install --cask claude-code", linux: "npm install -g @anthropic-ai/claude-code" },
};
const LINKS = { ffmpeg: "https://ffmpeg.org/download.html", chrome: "https://www.google.com/chrome/", python: "https://www.python.org/downloads/", claude: "https://code.claude.com/docs/en/setup" };
const how = (p: keyof typeof INSTALL) => ({ command: INSTALL[p][process.platform], link: LINKS[p] });
const works = async (program: string, args: string[]) => { try { await execute(program, args, { timeoutMs: 30_000 }); return true; } catch { return false; } };

async function voiceCheck(): Promise<Check> {
  const py = python();
  return { name: "Voice", problem: py && await works(py, ["-c", "import edge_tts"]) ? null : "Not prepared yet. It reads the script aloud, for free.", command: "npm run setup" };
}
async function aiCheck(name: string): Promise<Check> {
  const label = { "claude-code": "Claude Code", codex: "Codex", openrouter: "OpenRouter" }[name] ?? name, missing = providers.text[name].ready();
  if (missing) return { name: label, problem: missing, ...(name === "claude-code" ? how("claude") : {}) };
  const problem = await signInProblem(name);
  return { name: label, problem, command: name === "codex" ? "codex login" : "claude auth login" };
}
const programChecks = (): Check[] => {
  let noFfmpeg: string | null = null;
  try { ffmpeg("ffmpeg"); ffmpeg("ffprobe"); } catch { noFfmpeg = "Not found. It puts sound and image together."; }
  return [
    { name: "Factory files", problem: fs.existsSync(path.join(ROOT, "node_modules/hyperframes/bin/hyperframes.mjs")) ? null : "Not installed yet.", command: "npm ci --ignore-scripts" },
    { name: "FFmpeg", problem: noFfmpeg, ...how("ffmpeg") },
    { name: "Google Chrome", problem: findChrome() ? null : "Not found. It draws the scenes.", ...how("chrome") },
  ];
};

/** Everything the usual request needs. One AI for text is enough. */
export async function checkSetup(): Promise<Check[]> {
  const [voice, ...ais] = await Promise.all([voiceCheck(), ...Object.keys(providers.text).map(aiCheck)]);
  const ready = ais.find((x) => !x.problem);
  return [...programChecks(), voice, ready ?? ais[0]];
}

/** Refuses a request this computer can't finish, before anything is created or spent. */
export async function assertReady(p: VideoRequest) {
  const text = new Set([p.providers.script, p.providers.review, ...(["code", "auto", "satellite"].includes(p.scenes) ? [p.providers.scenes] : []), ...(p.languages.length > 1 ? [p.providers.translation] : [])].map((x) => separate(x).provider));
  const plain = (kind: "voice" | "image" | "video" | "stock", name: string): Check => ({ name, problem: providers[kind][name].ready() });
  const voice = separate(p.providers.voice).provider;
  const checks = [...programChecks(), ...await Promise.all([voice === "edge" ? voiceCheck() : plain("voice", voice), ...[...text].map(aiCheck)])];
  if (p.scenes === "image" || p.scenes === "video") checks.push(plain(p.scenes, separate(p.providers[p.scenes]).provider));
  if (p.scenes === "stock") checks.push(plain("stock", "pexels"));
  const missing = checks.filter((x) => x.problem);
  if (missing.length) throw new UsageError(`This computer isn't ready for this video yet.\n${describe(missing)}`);
}
export const describe = (checks: Check[]) => checks.map((c) => (c.problem ? `${c.name}: ${c.problem}${c.command ? ` Run: ${c.command}` : c.link ? ` Get it at: ${c.link}` : ""}` : `${c.name}: ready`)).join("\n");

/** Finds a Python that really runs: on Windows, "python" may be only a shortcut to the store. */
async function realPython(): Promise<string | null> {
  const names = process.platform === "win32" ? ["python.exe", "python3.exe"] : ["python3", "python"], found: string[] = [];
  for (const d of (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter)) if (d) for (const n of names) found.push(path.join(d, n));
  // Just installed: the open terminal can't see it yet.
  for (const base of [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs/Python"), process.env.ProgramFiles]) if (base && fs.existsSync(base)) for (const d of fs.readdirSync(base).filter((x) => /^Python3\d+$/.test(x)).sort().reverse()) found.push(path.join(base, d, "python.exe"));
  for (const p of new Set(found)) if (fs.existsSync(p) && await works(p, ["-c", "import sys, venv, ensurepip; sys.exit(sys.version_info < (3, 9))"])) return p;
  return null;
}
/** Prepares the voice. It can run again at any time. */
export async function prepareVoice(notify: (m: string) => void) {
  if (!(await voiceCheck()).problem) return;
  const own = path.join(ROOT, ".venv"), inside = path.join(own, process.platform === "win32" ? "Scripts/python.exe" : "bin/python"), list = path.join(ROOT, "requirements.txt");
  notify("Preparing the voice. This takes about a minute...");
  if (!(await works(inside, ["-m", "pip", "--version"]))) {
    const base = await realPython();
    if (base) await execute(base, ["-m", "venv", own]);
    else {
      const uv = findProgram("uv");
      if (!uv) throw new UsageError(`Python 3.9 or newer wasn't found. ${how("python").command ? `Run: ${how("python").command}` : `Get it at: ${LINKS.python}`}\nThen run again: npm run setup`);
      if (!fs.existsSync(inside)) await execute(uv, ["venv", "--python", "3.13", own]);
      await execute(uv, ["pip", "install", "--python", inside, "-r", list]);
      return;
    }
  }
  await execute(inside, ["-m", "pip", "install", "--disable-pip-version-check", "-q", "-r", list]);
}
