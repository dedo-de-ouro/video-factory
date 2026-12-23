import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { UsageError } from "./types.ts";

export interface ProcessOptions { input?: string; folder?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number; allowError?: boolean }

/** Looks for a program in PATH, including the .cmd files npm creates on Windows. */
export function findProgram(name: string): string | null {
  const finalVideos = process.platform === "win32" ? [".exe", ".cmd"] : [""];
  for (const p of (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter)) for (const f of finalVideos) {
    const c = path.join(p, name + f);
    if (p && fs.existsSync(c)) return c;
  }
  return null;
}

function kill(pid: number) {
  if (process.platform === "win32") spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  else try { process.kill(-pid, "SIGKILL"); } catch { /* already finished */ }
}

export function execute(program: string, args: string[], o: ProcessOptions = {}): Promise<{ output: string; error: string; code: number }> {
  return new Promise((ok, fail) => {
    const cmd = program.toLowerCase().endsWith(".cmd");
    // A .cmd only opens through the shell, so its arguments can't contain anything the shell interprets.
    if (cmd && args.some((a) => !/^[\w.,:/\\=@()* -]*$/.test(a))) return fail(new Error("Argument not allowed for a .cmd program"));
    const p = spawn(cmd ? `"${program}"` : program, cmd ? args.map((a) => (/^[\w.:/-]+$/.test(a) ? a : `"${a}"`)) : args, { cwd: o.folder, env: o.env ?? process.env, shell: cmd, windowsHide: true, detached: process.platform !== "win32" });
    let output = "", error = "", timedOut = false;
    const timer = setTimeout(() => { timedOut = true; if (p.pid) kill(p.pid); }, o.timeoutMs ?? 600_000);
    p.stdout.setEncoding("utf8").on("data", (d) => (output += d));
    p.stderr.setEncoding("utf8").on("data", (d) => (error += d));
    p.stdin.on("error", () => { /* the program closed its input early; the exit code tells the story */ });
    p.on("error", (e) => { clearTimeout(timer); fail(e); });
    p.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) fail(new Error(`${path.basename(program)} ran out of time`));
      else if (code && !o.allowError) fail(new Error(`${path.basename(program)} failed (${code}): ${(error || output).trim().slice(-900)}`));
      else ok({ output, error, code: code ?? 0 });
    });
    p.stdin.end(o.input ?? "");
  });
}

/** Google Chrome, or the one set in FACTORY_CHROME. */
export function findChrome(): string | undefined {
  const windows = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter(Boolean).map((p) => path.join(p!, "Google/Chrome/Application/chrome.exe"));
  return [process.env.FACTORY_CHROME, ...windows, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((c) => c && fs.existsSync(c));
}

let ffmpegFolder: string | undefined;
/** Uses FFmpeg from PATH or, on Windows, the one installed by winget that the terminal can't see yet. */
export function ffmpeg(name: "ffmpeg" | "ffprobe"): string {
  const direct = findProgram(name);
  if (direct) return direct;
  if (!ffmpegFolder && process.env.LOCALAPPDATA) {
    const base = path.join(process.env.LOCALAPPDATA, "Microsoft/WinGet/Packages");
    for (const d of fs.existsSync(base) ? fs.readdirSync(base).filter((x) => x.startsWith("Gyan.FFmpeg")) : [])
      for (const v of fs.readdirSync(path.join(base, d))) if (fs.existsSync(path.join(base, d, v, "bin", "ffmpeg.exe"))) ffmpegFolder = path.join(base, d, v, "bin");
  }
  if (!ffmpegFolder) throw new UsageError("FFmpeg not found. To see how to install it, run: npm run setup");
  return path.join(ffmpegFolder, `${name}.exe`);
}
export const durationOf = async (file: string) => Number((await execute(ffmpeg("ffprobe"), ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file])).output);
