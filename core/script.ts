import type { Origin, Script } from "./types.ts";

export const SCRIPT_FORMAT = `{"title": "up to 90 characters", "description": "...", "tags": ["..."], "scenes": [{"id": "hook", "line": "...", "visual": "...", "origin": "code", "screen": {"key": "text"}}], "sources": [{"claim": "...", "url": "an address you opened or the calculation"}]}`;

export function checkScript(v: unknown, origins: Origin[], base?: Script): Script {
  const errors: string[] = [], r = v as Script;
  const text = (x: unknown, name: string, max: number) => { if (typeof x !== "string" || !x.trim() || x.length > max) errors.push(`${name} must be text of up to ${max} characters`); };
  text(r.title, "title", 100); text(r.description, "description", 5000);
  if (!Array.isArray(r.tags) || r.tags.some((t) => typeof t !== "string")) errors.push("tags must be a list of texts");
  if (!Array.isArray(r.sources) || r.sources.some((f) => typeof f?.claim !== "string" || typeof f?.url !== "string")) errors.push("sources must be a list with claim and url");
  if (!Array.isArray(r.scenes) || !r.scenes.length || r.scenes.length > 80) errors.push("scenes must have 1 to 80 items");
  else {
    r.scenes.forEach((c, i) => {
      if (!/^[a-z][a-z0-9]{0,23}$/.test(c?.id)) errors.push(`scene ${i + 1}: id must be one lowercase word without accents`);
      text(c?.line, `scene ${i + 1}: line`, 1500); text(c?.visual, `scene ${i + 1}: visual`, 3000);
      if (!origins.includes(c?.origin)) errors.push(`scene ${i + 1}: origin accepts ${origins.join(", ")}`);
      if (typeof c?.screen !== "object" || !c.screen || Object.entries(c.screen).some(([k, t]) => !/^[a-z]\w{0,30}$/i.test(k) || typeof t !== "string" || t.length > 120)) errors.push(`scene ${i + 1}: screen must have simple keys and texts of up to 120 characters`);
    });
    if (new Set(r.scenes.map((c) => c?.id)).size !== r.scenes.length) errors.push("there are scenes with the same id");
    if (base && !errors.length) base.scenes.forEach((b, i) => {
      const c = r.scenes[i];
      if (r.scenes.length !== base.scenes.length || c.id !== b.id || Object.keys(c.screen).sort().join() !== Object.keys(b.screen).sort().join()) errors.push(`scene ${b.id} must keep its position, id and screen keys`);
    });
  }
  if (errors.length) throw new Error([...new Set(errors)].join("; "));
  // Copies only the known fields.
  return { title: r.title.trim(), description: r.description.trim(), tags: r.tags, sources: base?.sources ?? r.sources.map(({ claim, url }) => ({ claim, url })), scenes: r.scenes.map((c, i) => ({ id: c.id, line: c.line.replace(/\s+/g, " ").trim(), visual: base?.scenes[i].visual ?? c.visual, origin: base?.scenes[i].origin ?? c.origin, screen: c.screen })) };
}
