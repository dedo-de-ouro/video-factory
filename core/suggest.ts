// The assistant that fills in the group and channel forms. It saves nothing: the person reviews and saves.
import { askPlan, extractJson, instructions } from "./ai.ts";
import { assertUniqueName, getGroup, listGroups, readChannelData } from "./registry.ts";
import { UsageError } from "./types.ts";

type Data = Record<string, unknown>;
const only = (o: Data, keys: string[]) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));

/** With a group, suggests one channel for it. Without one, suggests a group with its channels. */
export async function suggest(idea: string, groupId = "") {
  if (idea.trim().length < 5 || idea.length > 1000) throw new UsageError("Describe your idea in 5 to 1000 characters.");
  const groups = listGroups(), group = groups.find((g) => g.id === groupId);
  if (groupId && !group) throw new UsageError(`Group "${groupId}" doesn't exist.`);
  const read = (text: string) => {
    const j = extractJson(text) as Data;
    if (group) {
      const c = readChannelData({ ...only(j, ["name", "tone", "visual", "rules"]), languages: group.channels[0]?.languages ?? ["pt-BR"], platforms: ["youtube"] });
      assertUniqueName("channels", c.name);
      return { name: c.name, tone: c.tone, visual: c.visual, rules: c.rules };
    }
    const g = getGroup(only(j, ["name", "tone", "visual", "colors", "rules", "alwaysApprove"])), channels = (Array.isArray(j.channels) ? j.channels : []).map((x) => String(x).trim()).filter(Boolean);
    if (g.colors.length !== 5) throw new Error("colors must have 5 different colors in the format #RRGGBB");
    if (!channels.length || channels.length > 5 || channels.some((c) => c.length > 60) || new Set(channels.map((c) => c.toLowerCase())).size !== channels.length) throw new Error("channels must be a list of 1 to 5 different names, up to 60 characters each");
    assertUniqueName("groups", g.name); for (const c of channels) assertUniqueName("channels", c);
    return { ...g, channels };
  };
  const shape = group
    ? `Suggest one channel for the group below. Leave tone or visual empty when the group's already fits, and give only rules that add to the group's.\n${JSON.stringify({ name: group.name, tone: group.tone, visual: group.visual, rules: group.rules })}\n\nReply with JSON only: {"name": "", "tone": "", "visual": "", "rules": [""]}`
    : 'Suggest a group and its channels.\n\nReply with JSON only: {"name": "", "tone": "", "visual": "", "colors": ["#RRGGBB"], "rules": [""], "alwaysApprove": ["script", "publishing"], "channels": ["channel name"]}. alwaysApprove can be an empty list.';
  const message = `The person's idea:\n${idea.trim()}\n\n${shape}\nLimits in characters: name 60, tone 300, visual 600, each rule 300.\nNames already in use: ${groups.flatMap((g) => [g.name, ...g.channels.map((c) => c.name)]).join(", ") || "none"}`;
  return askPlan(instructions("channel", ""), message, read);
}
