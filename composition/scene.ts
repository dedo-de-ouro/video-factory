import { UsageError } from "../core/types.ts";

// The middle three only matter in the script; in the drawing, "window" may just be a class name.
const FORBIDDEN: [RegExp, string, true?][] = [
  [/\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|Worker|SharedWorker|RTCPeerConnection)\b/, "platform"],
  [/\bimport\s*[({'"*]|\beval\b|\bFunction\b|\.constructor\b/, "load or build code", true],
  [/\b(document\.cookie|localStorage|sessionStorage|indexedDB|navigator|location|parent|opener|postMessage|globalThis|window|self|top\s*\.)/, "access to the page or the browser", true],
  [/\b(setTimeout|setInterval|requestAnimationFrame|requestIdleCallback)\b|\bDate\b|performance\.now|Math\.random/, "a clock or random number that changes every time", true],
  [/repeat\s*:\s*-1/, "infinite repetition"],
  [/@import|@font-face|@keyframes|\burl\s*\(\s*['"]?(?!#)/i, "an external resource in the style"],
  [/<\s*(iframe|object|embed|link|meta|base|form|audio|video|img|foreignObject|template)\b/i, "a forbidden element"],
  [/\s(src|srcset|action|formaction)\s*=|\bhref\s*=\s*['"]?(?!['"]?#)/i, "an external address"],
  [/\son\w+\s*=/i, "an event attribute"],
];
/** Splits and checks the code the AI wrote. It helps catch mistakes; the real isolation is the page's policy. */
export function parseScene(reply: string, id: string) {
  const html = (reply.match(/```(?:html)?\s*\n([\s\S]*?)```/)?.[1] ?? reply).trim(), errors: string[] = [];
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/gi)], scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  if (scripts.length !== 1 || (html.match(/<script/gi)?.length ?? 0) !== 1) errors.push("must have a single <script>");
  if ((html.match(/<style/gi)?.length ?? 0) !== styles.length) errors.push("<style> can't have attributes");
  if (html.length > 120_000) errors.push("the scene is too large");
  const code = scripts.map((m) => m[1]).join("\n");
  for (const [re, name, scriptOnly] of FORBIDDEN) { const m = (scriptOnly ? code : html).match(re); if (m) errors.push(`can't use ${name} (${m[0].trim().slice(0, 40)})`); }
  for (const m of html.matchAll(/\bid\s*=\s*["']([^"']*)/g)) if (!m[1].startsWith(`${id}-`)) errors.push(`the id "${m[1]}" must start with ${id}-`);
  // HyperFrames refuses the whole video because of this, so the scene goes back to the AI now.
  if (/querySelector(All)?\s*\(\s*`[^`]*\$\{/.test(code)) errors.push("querySelector can't have a text with ${...} inside: use api.q, or keep the elements in a list when creating them");
  const script = scripts[0]?.[1].trim() ?? "";
  if (!/^Factory\.scene\(/.test(script)) errors.push("the <script> must be a single call to Factory.scene");
  else try { new Function("Factory", "gsap", script); } catch (e) { errors.push(`error in the script: ${(e as Error).message}`); }
  if (errors.length) throw new UsageError(errors.join("; "));
  return { style: styles.map((m) => m[1]).join("\n"), body: html.replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>/gi, "").trim(), script };
}
