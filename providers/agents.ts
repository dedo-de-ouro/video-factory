// Claude Code and Codex, used through the installation and account of whoever runs the factory.
// They only return text: the core writes the files, after checking the reply.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findProgram, execute } from "../core/process.ts";
import { PlanLimit, UsageError } from "../core/types.ts";
import type { PlanUsage, TextRequest, Text } from "./types.ts";

/** The agents don't need the other providers' keys. */
function environment() {
  const env = { ...process.env };
  for (const k of ["OPENROUTER_API_KEY", "PEXELS_API_KEY", "YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET", "BUFFER_API_KEY", "CLAUDECODE"]) delete env[k];
  return env;
}
/** Empty working folder: the agent can't see the project or the person's files. */
async function inEmptyFolder<T>(images: string[], fn: (folder: string, names: string[]) => Promise<T>): Promise<T> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "factory-agent-"));
  try {
    const names = images.map((a, i) => { const n = `frame-${i + 1}${path.extname(a)}`; fs.copyFileSync(a, path.join(folder, n)); return n; });
    return await fn(folder, names);
  } finally { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}

/** Installed isn't enough: without an account, the first step would fail. Null also when the program doesn't say. */
export async function signInProblem(name: string): Promise<string | null> {
  const key = name === "claude-code" ? "ANTHROPIC_API_KEY" : name === "codex" ? "OPENAI_API_KEY" : null, program = key && findProgram(name === "codex" ? "codex" : "claude");
  if (!key || !program || process.env[key]) return null;
  try {
    const r = await execute(program, name === "codex" ? ["login", "status"] : ["auth", "status"], { env: environment(), timeoutMs: 20_000, allowError: true });
    return /"loggedIn":\s*false|not logged in/i.test(r.output + r.error) ? "It is installed, but not signed in to your account." : null;
  } catch { return null; }
}

/** The models this ChatGPT account offers. Empty when Codex doesn't say, and then it uses its own choice. */
export async function codexModels(): Promise<{ id: string; name: string }[]> {
  const program = findProgram("codex"); if (!program) return [];
  try {
    const r = await execute(program, ["debug", "models"], { env: environment(), timeoutMs: 20_000 }), l = (JSON.parse(r.output) as { models: { slug: string; display_name?: string; visibility?: string }[] }).models;
    return l.filter((m) => m.visibility === "list" && /^[\w.-]+$/.test(m.slug)).slice(0, 8).map((m) => ({ id: m.slug, name: (m.display_name || m.slug).replace(/-(?=[A-Z][a-z])/g, " ") }));
  } catch { return []; }
}

/** One JSON per line. Besides the reply, it says how much of the plan is used. */
export function readStream(output: string) {
  let reply: { result?: string; is_error?: boolean; total_cost_usd?: number } | undefined, plan: PlanUsage | undefined;
  for (const line of output.split("\n")) {
    if (!/"type":\s*"(result|rate_limit_event)"/.test(line)) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.type === "result") reply = j;
    const w = j.type === "rate_limit_event" && j.rate_limit_info?.unifiedWindows, read = (x?: { utilization?: unknown; resetsAt?: unknown }) => (typeof x?.utilization === "number" && typeof x.resetsAt === "number" ? { used: x.utilization, resets: x.resetsAt } : null);
    if (w) plan = { five: read(w.five_hour), week: read(w.seven_day) };
  }
  return { reply, plan };
}

/** When a full plan renews. Without a date in the reply, it is worth trying again in half an hour. */
export function limitOf(message: string, plan: PlanUsage | undefined, clock = Date.now()): PlanLimit | null {
  if (!/\blimit\b/i.test(message) || !/\b(hit|reached|resets?)\b/i.test(message) || message.length > 400) return null;
  const full = [plan?.five, plan?.week].filter((x) => x && x.used >= .99 && x.resets * 1000 > clock).map((x) => x!.resets * 1000);
  return new PlanLimit(`Claude Code: ${message}`, full.length ? Math.max(...full) : clock + 30 * 60_000);
}

export const claudeCode: Text = {
  isPaid: () => Boolean(process.env.ANTHROPIC_API_KEY),
  ready: () => (findProgram("claude") ? null : "Not found. It writes the videos with your Claude plan."),
  async generate({ system, message, model, search, images = [] }: TextRequest) {
    const program = findProgram("claude");
    if (!program) throw new UsageError("Claude Code not found. Install it or change the provider in the request.");
    return inEmptyFolder(images, async (folder, names) => {
      const use = [...(search ? ["WebSearch", "WebFetch"] : []), ...(names.length ? ["Read"] : [])];
      const args = ["-p", "--safe-mode", "--no-session-persistence", "--output-format", "stream-json", "--verbose", "--tools", use.join(",")];
      const allowTools = [...(search ? ["WebSearch", "WebFetch"] : []), ...(names.length ? ["Read(./**)"] : [])];
      if (allowTools.length) args.push("--allowedTools", allowTools.join(","));
      if (model) args.push("--model", model);
      const getVideo = names.length ? `\n\nBefore replying, read these images in the current folder: ${names.join(", ")}` : "";
      const r = await execute(program, args, { input: `${system}\n\n---\n\n${message}${getVideo}`, folder, env: environment(), timeoutMs: 900_000, allowError: true });
      const { reply: j, plan } = readStream(r.output);
      if (!j) throw new Error(`Claude Code didn't reply as expected: ${(r.error || r.output).slice(-500)}`);
      const full = j.is_error ? limitOf(j.result ?? "", plan) : null;
      if (full) throw full;
      if (j.is_error || !j.result) throw new Error(`Claude Code: ${j.result ?? "empty reply"}`);
      // On a subscription, the reported amount is only a reference and isn't charged.
      return { text: j.result, usd: process.env.ANTHROPIC_API_KEY ? j.total_cost_usd ?? 0 : 0, plan };
    });
  },
};

export const codex: Text = {
  isPaid: () => Boolean(process.env.OPENAI_API_KEY),
  ready: () => (findProgram("codex") ? null : "Not found. Install it and sign in to your account."),
  async generate({ system, message, model, search, images = [] }: TextRequest) {
    const program = findProgram("codex");
    if (!program) throw new UsageError("Codex not found. Install it or change the provider in the request.");
    return inEmptyFolder(images, async (folder, names) => {
      const args = ["exec", "--sandbox", "read-only", "--skip-git-repo-check", "--output-last-message", "reply.txt"];
      if (search) args.push("-c", "tools.web_search=true");
      if (model) args.push("--model", model);
      for (const n of names) args.push("--image", n);
      await execute(program, [...args, "-"], { input: `${system}\n\n---\n\n${message}`, folder, env: environment(), timeoutMs: 900_000 });
      const text = fs.readFileSync(path.join(folder, "reply.txt"), "utf8");
      if (!text.trim()) throw new Error("Codex returned an empty reply.");
      return { text, usd: 0 };
    });
  },
};
