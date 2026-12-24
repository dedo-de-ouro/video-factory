// ---------- Language ----------
const LANGUAGE = "factory-language";
/** Languages of the screens. Each one is a file in web/lang. English is the text in this code. */
const dictionaries = await fetch("/api/interface").then((r) => r.json(), () => ({}));
const locale = (() => { try { const x = localStorage.getItem(LANGUAGE); return Object.hasOwn(dictionaries, x) ? x : "en"; } catch { return "en"; } })();
const dictionary = dictionaries[locale] ?? { texts: {}, messages: {} };
const fill = (text, values) => text.replace(/\{(\d)\}/g, (_, i) => values[i]);
/** Translates a text of the screen: T`Edit ${name}` looks up "Edit {0}". Without a translation, it stays in English. */
function T(parts, ...values) { const key = parts.reduce((a, x, i) => `${a}{${i - 1}}${x}`); return fill(dictionary.texts[key] ?? key, values); }
const patterns = Object.entries(dictionary.messages).filter(([k]) => k.includes("{0}")).map(([k, to]) => [new RegExp(`^${k.split(/\{\d\}/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]*?)")}$`), to]);
/** Translates a message that came from the factory. An unknown one stays in English. */
function known(text) {
  if (typeof text !== "string" || locale === "en") return text;
  if (Object.hasOwn(dictionary.messages, text)) return dictionary.messages[text];
  for (const [from, to] of patterns) { const m = from.exec(text); if (m) return fill(to, m.slice(1).map(known)); }
  return text;
}
/** A name in the middle of a sentence. German keeps the capital letter of nouns. */
const lower = (x) => (locale === "de" ? x : x[0].toLowerCase() + x.slice(1));
document.documentElement.lang = locale;
{
  const all = [["en", "English"], ...Object.entries(dictionaries).map(([k, d]) => [k, d.name])], list = document.getElementById("language");
  list.append(...all.map(([k, name]) => { const o = new Option(name, k, false, k === locale); o.lang = k; return o; }));
  // The texts are read once, so the page opens again in the new language.
  list.addEventListener("change", () => { try { localStorage.setItem(LANGUAGE, list.value); } catch { /* no space: stays as it is */ } location.reload(); });
}

const screen = document.getElementById("screen"), dialog = document.getElementById("dialog"), notice = document.getElementById("notice");
let options;

/** Creates an element. Text always goes in as text, never as HTML. */
function el(name, attributes = {}, ...children) {
  const e = document.createElement(name);
  for (const [k, v] of Object.entries(attributes)) {
    if (v === undefined || v === false || v === null) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== "list" && k !== "form") e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...children.flat().filter((f) => f !== null && f !== undefined && f !== false));
  return e;
}
async function api(route, body) {
  let r;
  try { r = await fetch(`/api/${route}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}); }
  catch { throw new Error(T`The factory didn't respond. Check that it is open in the terminal.`); }
  const j = await r.json();
  if (!r.ok) throw new Error(known(j.error));
  return j;
}
const reload = async () => { options = await api("options"); };
let timer;
/** The fixed footer moves up while a notice is showing, so neither covers the other. */
const noticeSpace = () => document.documentElement.style.setProperty("--notice", `${notice.offsetHeight}px`);
new MutationObserver(noticeSpace).observe(notice, { childList: true });
addEventListener("resize", noticeSpace);
function notify(text, undo) {
  clearTimeout(timer);
  notice.replaceChildren(text, ...(undo ? [el("button", { type: "button", onclick: undo }, T`Undo`)] : []));
  timer = setTimeout(() => notice.replaceChildren(), 10_000);
}
/** An error already shown next to its field. */
class FieldError extends Error {}
/** Shows the error next to the field, marks it and takes the person there. */
function refuse(input, message) {
  const box = input.closest("fieldset") ?? input.parentElement, before = input.getAttribute("aria-describedby");
  if (!box.querySelector(".field-error")) {
    const p = el("p", { className: "error field-error", id: `e${++serial}`, role: "alert" }, message);
    box.append(p); input.setAttribute("aria-invalid", "true"); input.setAttribute("aria-describedby", [before, p.id].filter(Boolean).join(" "));
    box.addEventListener("input", () => { p.remove(); input.removeAttribute("aria-invalid"); before ? input.setAttribute("aria-describedby", before) : input.removeAttribute("aria-describedby"); }, { once: true });
  }
  input.focus({ preventScroll: true }); box.scrollIntoView({ block: "center" });
  throw new FieldError(message);
}
/** Runs an action with the button locked, so a double click doesn't repeat it. */
async function busy(button, error, fn) {
  error.textContent = ""; button.disabled = true;
  try { await fn(); } catch (e) { if (e instanceof FieldError) return; error.textContent = e.message; error.scrollIntoView({ block: "nearest" }); } finally { button.disabled = false; }
}

let serial = 0;
function field(caption, input, help) {
  input.id ||= `c${++serial}`;
  const hint = help && el("p", { className: "hint", id: `${input.id}-help` }, help);
  if (hint) input.setAttribute("aria-describedby", hint.id);
  return el("div", {}, el("label", { className: "label", htmlFor: input.id }, caption), input, hint);
}
/** A style's picture, or a quiet space of the same size. */
const thumb = (src) => (src ? el("img", { className: "thumb", src, alt: "", loading: "lazy" }) : el("span", { className: "thumb", ariaHidden: "true" }));
const pictureOf = (s) => (s?.example ? `/api/styles/${encodeURIComponent(s.id)}/example?v=${s.example}` : null);
const styleOf = (id) => options.styles.find((s) => s.id === id);
/** Choice buttons. items: [{value, name, hint, color, picture, missing}]. */
function choice(title, items, checkedOnes, { multiple = false, frames = false, first = Infinity, changed = () => {} } = {}) {
  const name = `e${++serial}`;
  const inputs = items.map((i) => el("input", { type: multiple ? "checkbox" : "radio", name: name, value: i.value, checked: checkedOnes.includes(i.value), disabled: Boolean(i.missing), onchange: () => changed(read()) }));
  const read = () => inputs.filter((x) => x.checked).map((x) => x.value);
  // A long list starts short, unless the current choice would be hidden.
  const short = items.length > first + 1 && !items.slice(first).some((i) => checkedOnes.includes(i.value));
  const box = el("fieldset", {}, el("legend", {}, title), el("div", { className: frames ? "frames" : "options" }, items.map((i, k) => {
    const dot = i.color && el("span", { className: "color", ariaHidden: "true" }); if (dot) dot.style.background = i.color;
    const sample = i.sample && el("span", { className: "sample-theme", "data-theme": i.sample, ariaHidden: "true" }, el("i"), el("i"));
    return el("label", { className: "option", hidden: short && k >= first }, inputs[k], sample, i.picture !== undefined && thumb(i.picture), dot, el("span", {}, i.name), (i.missing || i.hint) && el("small", {}, i.missing || i.hint));
  })), short && el("button", { type: "button", className: "more", onclick: (e) => { box.querySelectorAll(".option").forEach((o) => { o.hidden = false; }); e.target.remove(); inputs[first].focus(); } }, T`Show ${items.length - first} more`));
  return Object.assign(box, { read });
}
const checkboxes = (title, items, checkedOnes) => {
  const e = items.map(([value, name]) => ({ name, c: el("input", { type: "checkbox", value: value, checked: checkedOnes.includes(value) }) }));
  return Object.assign(el("fieldset", {}, el("legend", {}, title), e.map((x) => el("label", { className: "check" }, x.c, x.name))), { read: () => e.filter((x) => x.c.checked).map((x) => x.c.value), boxes: e.map((x) => x.c) });
};
const rows = (t) => t.split("\n").map((x) => x.trim()).filter(Boolean);
const GATES = [["script", T`Script`], ["preview", T`Preview`], ["publishing", T`Publishing`]];
const activeOnes = () => options.groups.filter((g) => !g.archived).map((g) => ({ ...g, channels: g.channels.filter((c) => !c.archived) }));
const languageName = (id) => { const n = locale === "en" ? options.languages[id]?.name ?? id : new Intl.DisplayNames(locale, { type: "language" }).of(id); return n[0].toUpperCase() + n.slice(1); };
const languageItems = () => Object.keys(options.languages).map((v) => ({ value: v, name: languageName(v) }));
const platformItems = () => Object.entries(options.platforms).map(([v, d]) => ({ value: v, name: d.name }));
const listOf = (l) => new Intl.ListFormat(locale).format(l);
/** English shows dates and money the American way. */
const FORMATS = locale === "en" ? "en-US" : locale;
const number = (x) => x.toLocaleString(FORMATS);
const percent = (x) => x.toLocaleString(FORMATS, { style: "percent", maximumFractionDigits: 0 });
const span = (seconds) => { const m = Math.round(seconds / 60), h = Math.floor(m / 60); return m < 1 ? T`less than 1 min` : [h && `${h} h`, m % 60 && `${m % 60} min`].filter(Boolean).join(" "); };
/** For what is still ahead, which is never exact: at least 1 min. */
const ahead = (seconds) => span(Math.max(60, seconds));
const hour = (ms) => new Date(ms).toLocaleTimeString(FORMATS, { hour: "numeric", minute: "2-digit" });
/** A bar from 0 to 1. The number is always written beside it. */
function bar(label, cssClass = "") {
  const inner = el("i"), node = el("div", { className: `bar ${cssClass}`, role: "progressbar", ariaLabel: label, ariaValueMin: "0", ariaValueMax: "100" }, inner);
  return { node, set: (x) => { const p = Math.round(Math.max(0, Math.min(1, x)) * 100); inner.style.width = `${p}%`; node.ariaValueNow = String(p); node.classList.toggle("high", x >= .8); } };
}
const dollars = (v) => v.toLocaleString(FORMATS, { style: "currency", currency: "USD" });

// ---------- New video ----------
const DRAFT = "factory-draft";
const saved = () => { try { return JSON.parse(localStorage.getItem(DRAFT)) ?? {}; } catch { return {}; } };
const NAMES = { "claude-code": "Claude Code", codex: "Codex", openrouter: "OpenRouter", edge: T`Edge, free` };

function newVideo() {
  const groups = activeOnes().filter((g) => g.channels.length);
  if (!groups.length) return screen.replaceChildren(el("h1", {}, T`New video`), el("div", { className: "card body" }, el("p", {}, T`To create a video, add a group and at least one channel in it.`), el("div", {}, el("button", { type: "button", className: "primary", onclick: () => { location.hash = "channels"; } }, T`Add channels`))));

  const r = saved(), S = { topic: "", duration: 90, scenes: "code", limit: 0, ...r };
  const channelOf = (id) => groups.flatMap((g) => g.channels).find((c) => c.id === id);
  let channel = channelOf(S.channel) ?? groups[0].channels[0], group = groups.find((g) => g.id === channel.group);
  const ofChannel = !channelOf(r.channel);
  S.languages = (ofChannel ? channel.languages : S.languages ?? channel.languages).filter((x) => options.languages[x]);
  S.platforms = (ofChannel ? channel.platforms : S.platforms ?? channel.platforms).filter((x) => options.platforms[x]);

  const topic = el("textarea", { rows: 2, maxLength: 500, value: S.topic, placeholder: T`Why ice floats`, oninput: () => { S.topic = topic.value; error.textContent = ""; store(); } });
  const channelSlot = el("div"), languageSlot = el("div"), platformSlot = el("div"), approveSlot = el("div"), styleSlot = el("div");
  const languages = () => languageSlot.replaceChildren(choice(T`Languages`, languageItems().map((i) => ({ ...i, hint: S.languages.length > 1 && S.languages[0] === i.value ? T`original` : null })), S.languages, { multiple: true, changed: (v) => {
    // Keeps the order of choice: the first is the original.
    S.languages = [...S.languages.filter((x) => v.includes(x)), ...v.filter((x) => !S.languages.includes(x))];
    const focused = document.activeElement?.value; languages(); languageSlot.querySelector(`input[value="${CSS.escape(focused ?? "")}"]`)?.focus(); summary();
  } }));
  const networks = () => platformSlot.replaceChildren(choice(T`Where you'll publish`, platformItems(), S.platforms, { multiple: true, changed: (v) => { S.platforms = v; summary(); } }));
  const approve = () => {
    const f = checkboxes(T`Stop for my approval`, GATES, [...(S.approve ?? GATES.map((p) => p[0])), ...group.alwaysApprove]);
    f.boxes.forEach((c) => { c.disabled = group.alwaysApprove.includes(c.value); c.addEventListener("change", () => { S.approve = f.read(); summary(); }); });
    if (group.alwaysApprove.length) f.append(el("p", { className: "hint" }, T`The group ${group.name} always requires: ${listOf(GATES.filter((p) => group.alwaysApprove.includes(p[0])).map((p) => lower(p[1])))}.`));
    approveSlot.replaceChildren(f);
  };
  // The draft may name a style that was archived since.
  if (S.style && (!styleOf(S.style) || styleOf(S.style).archived)) S.style = "";
  const styles = () => {
    const usual = styleOf(channel.style);
    styleSlot.replaceChildren(choice(T`Style`, [{ value: "", name: T`Same as the channel`, hint: usual?.name ?? T`The look written in it`, picture: pictureOf(usual) }, ...options.styles.filter((s) => !s.archived && s.id !== channel.style).map((s) => ({ value: s.id, name: s.name, picture: pictureOf(s) }))], [S.style ?? ""], { frames: true, first: 5, changed: ([v]) => { S.style = v; summary(); } }));
  };
  const useChannel = (c) => { S.style = ""; channel = c; S.channel = c.id; S.languages = [...c.languages]; S.platforms = [...c.platforms]; languages(); networks(); approve(); styles(); summary(); };
  const channels = () => channelSlot.replaceChildren(choice(T`Channel`, group.channels.map((c) => ({ value: c.id, name: c.name })), [channel.id], { changed: ([v]) => useChannel(channelOf(v)) }));
  const groupChoice = choice(T`Group`, groups.map((g) => ({ value: g.id, name: g.name, color: g.colors[0] })), [group.id], { changed: ([v]) => { group = groups.find((g) => g.id === v); channel = group.channels[0]; channels(); useChannel(channel); } });

  const missing = (kind) => { const p = options.providers[kind]; return p.some((x) => !x.missing) ? null : p[0].missing; };
  const sceneItems = [{ value: "code", name: T`Animation`, hint: T`Made in code` }, { value: "satellite", name: T`Satellite and museum`, hint: T`Real images, free`, missing: null }, { value: "image", name: T`AI images`, hint: T`OpenRouter, paid`, missing: missing("image") }, { value: "video", name: T`AI video`, hint: T`OpenRouter, paid`, missing: missing("video") }, { value: "stock", name: T`Stock footage`, hint: T`Pexels, free`, missing: missing("stock") }];
  if (sceneItems.find((i) => i.value === S.scenes)?.missing !== null && S.scenes !== "code") S.scenes = "code";
  const reasons = [...new Set(sceneItems.map((i) => i.missing).filter(Boolean))].map((r) => `${listOf(sceneItems.filter((i) => i.missing === r).map((i) => i.name))}: ${known(r)}`);
  const scenes = choice(T`How the scenes are made`, sceneItems.map((i) => ({ ...i, missing: i.missing && T`Needs setup` })), [S.scenes], { frames: true, changed: ([v]) => { S.scenes = v; media(); summary(); } });
  const time = el("span"), duration = el("input", { type: "range", min: 15, max: 600, step: 15, value: S.duration, oninput: () => { S.duration = Number(duration.value); summary(); } });
  const ceiling = el("span"), limit = el("input", { type: "range", min: 0, max: 50, step: 1, value: S.limit, oninput: () => { S.limit = Number(limit.value); summary(); } });

  const free = (n) => !options.providers.text.find((x) => x.name === n)?.missing, mine = !free("claude-code") && free("codex") ? "codex" : "claude-code";
  S.providers = { script: mine, scenes: mine, translation: mine, review: mine, voice: "edge", ...S.providers };
  // A choice saved before may name a program that is no longer here.
  if (mine === "codex") for (const k of ["script", "scenes", "translation", "review"]) if (S.providers[k] === "claude-code") S.providers[k] = mine;
  // The free models arrive after the screen; until then, the lists only have what this computer knows.
  let freeOnes = [];
  const redraw = [];
  const score = (m) => [m.drawing && T`drawing ${number(m.drawing)}`, m.intelligence !== null && T`intelligence ${number(m.intelligence)}`].filter(Boolean).join(", ") || T`no score`;
  const who = (role, name, kind) => {
    const id = `q-${role}`, list = el("select", { id, onchange: () => run() });
    const model = el("input", { type: "text", className: "full", placeholder: kind === "voice" ? "author/model#voice" : "author/model", ariaLabel: T`OpenRouter model for ${lower(name)}`, oninput: () => run() });
    const run = () => { model.hidden = list.value !== "openrouter"; S.providers[role] = list.value === "openrouter" ? `openrouter/${model.value.trim()}` : list.value; summary(); };
    const draw = () => {
      const now = S.providers[role], label = (p) => `${NAMES[p.name] ?? p.name}${p.missing ? ` (${T`unavailable`})` : ""}`, all = options.providers[kind], router = all.find((p) => p.name === "openrouter");
      // The review looks at pictures of the video.
      const free = kind === "text" && !router?.missing ? freeOnes.filter((m) => role !== "review" || m.sees).map((m) => ({ value: `openrouter/${m.id}`, text: `${m.name} (${score(m)})` })) : [], listed = free.some((x) => x.value === now), current = listed || !now.startsWith("openrouter") ? now : "openrouter";
      const item = (value, text, disabled = false) => el("option", { value, disabled, selected: value === current }, text);
      list.replaceChildren(...all.filter((p) => p !== router).map((p) => item(p.name, label(p), Boolean(p.missing))), ...(free.length ? [el("optgroup", { label: T`Free on OpenRouter` }, free.map((x) => item(x.value, x.text)))] : []), ...(router ? [item("openrouter", free.length ? T`Another OpenRouter model…` : label(router), Boolean(router.missing))] : []));
      model.hidden = current !== "openrouter"; if (!model.hidden) model.value = now.split("/").slice(1).join("/");
    };
    draw(); redraw.push(draw);
    return [el("label", { htmlFor: id }, name), list, model];
  };
  const scores = el("p", { className: "hint", hidden: true }, T`Scores come from independent tests published by OpenRouter: the higher, the better. The best free one in drawing is at the top. Free models can be busy at times.`);
  const updated = el("p", { className: "hint", role: "status" }), update = el("button", { type: "button", onclick: () => loadFree(true) }, T`Update list`);
  const refresh = el("div", { className: "row", hidden: Boolean(options.providers.text.find((x) => x.name === "openrouter")?.missing) }, updated, update);
  const artist = el("div", { className: "artist" }, who("scenes", T`AI that makes the animation`, "text"), refresh, scores);
  const loadFree = async (fresh = false) => {
    if (fresh) { update.disabled = true; updated.textContent = T`Updating…`; }
    try {
      const list = await api("free-models", fresh ? {} : undefined);
      if (!artist.isConnected) return;
      freeOnes = list.models; scores.hidden = !freeOnes.length; redraw.forEach((d) => d());
      updated.textContent = list.at ? T`List updated at ${hour(list.at)}.` : "";
    } catch { updated.textContent = T`Couldn't update the list. Try again in a moment.`; }
    if (fresh) { update.disabled = false; update.focus(); }
  };
  const missingList = [...new Set(["text", "voice"].flatMap((t) => options.providers[t]).filter((p) => p.missing).map((p) => `${NAMES[p.name] ?? p.name}: ${known(p.missing)}`))];
  const mediaSlot = el("div");
  const media = () => {
    artist.hidden = !["code", "satellite"].includes(S.scenes);
    if (S.scenes !== "image" && S.scenes !== "video") return mediaSlot.replaceChildren();
    const role = S.scenes; S.providers[role] ??= role === "image" ? "openrouter/google/gemini-nano-banana-3" : "openrouter/google/veo-3.1-lite";
    const m = el("input", { type: "text", value: S.providers[role].replace("openrouter/", ""), oninput: () => { S.providers[role] = `openrouter/${m.value.trim()}`; summary(); } });
    mediaSlot.replaceChildren(field(role === "image" ? T`OpenRouter image model` : T`OpenRouter video model`, m));
  };

  const total = el("strong"), pace = el("p", { className: "hint" }), cost = el("p", { className: "hint" }), hint = el("span", { className: "hint" }), error = el("p", { className: "error", role: "alert" });
  const formats = () => new Set(S.platforms.map((d) => options.platforms[d].format));
  const store = () => { try { localStorage.setItem(DRAFT, JSON.stringify(S)); } catch { /* no space: carry on without a draft */ } };
  let poll = 0, wait, waitPace;
  function summary() {
    S.channel = channel.id; error.textContent = "";
    const f = formats(), n = f.size * S.languages.length, m = Math.floor(S.duration / 60), s = S.duration % 60;
    time.textContent = [m && `${m} min`, s && `${s} s`].filter(Boolean).join(" ");
    ceiling.textContent = dollars(S.limit);
    total.textContent = n ? T`${n > 1 ? T`${n} videos` : T`1 video`} to ${channel.name}: ${S.languages.length > 1 ? T`${S.languages.length} languages` : T`1 language`}, ${listOf([f.has("16:9") && FORMAT["16:9"], f.has("9:16") && FORMAT["9:16"]].filter(Boolean))}` : T`Choose at least one language and one platform.`;
    const p = new Set([...(S.approve ?? GATES.map((x) => x[0])), ...group.alwaysApprove]).size;
    hint.textContent = p === 1 ? T`1 stop, up to ${dollars(S.limit)}` : T`${p} stops, up to ${dollars(S.limit)}`;
    const v = ++poll; clearTimeout(wait); clearTimeout(waitPace);
    if (!n) pace.textContent = "";
    else waitPace = setTimeout(async () => {
      try {
        const { total, learned, plan } = await api("time", { channel: channel.id, duration: S.duration, languages: S.languages, platforms: S.platforms, scenes: S.scenes, providers: S.providers }), five = plan?.five;
        if (v === poll) pace.textContent = [T`Takes about ${ahead(total)}.`, !learned && T`First estimate: it gets better with each video.`, five?.used >= .8 && Object.values(S.providers).includes("claude-code") && T`Your Claude plan is at ${percent(five.used)} of the 5-hour limit, which renews at ${hour(five.resets * 1000)}.`].filter(Boolean).join(" ");
      } catch { if (v === poll) pace.textContent = ""; }
    }, 300);
    // The script searches the web, which OpenRouter charges for even with a free model.
    const onRouter = (x) => S.providers[x].startsWith("openrouter"), freeModel = (x) => S.providers[x].endsWith(":free");
    const anyPaid = onRouter("script") || onRouter("voice") || ["scenes", "translation", "review"].some((x) => onRouter(x) && !freeModel(x));
    if (S.scenes === "video" && n) {
      cost.textContent = T`Calculating the price…`;
      wait = setTimeout(async () => {
        let t;
        try { const { usd } = await api("forecast", { video: S.providers.video, duration: S.duration, formats: f.size }); t = usd === null ? T`This model doesn't say its price in advance.` : [T`Scenes from ${dollars(usd)}.`, usd > S.limit && T`Raise the spending limit to allow it.`].filter(Boolean).join(" "); } catch (e) { t = e.message; }
        if (v === poll) cost.textContent = t;
      }, 400);
    } else if (S.scenes === "image" || anyPaid) cost.textContent = S.limit ? T`The cost shows up after each use, up to the spending limit.` : [onRouter("script") && freeModel("script") && T`OpenRouter charges for the script's web search, even with a free model.`, T`Raise the spending limit to allow paid use.`].filter(Boolean).join(" ");
    else cost.textContent = T`No charge per use. It counts toward your AI plan's limit.`;
    store();
  }

  const create = el("button", { type: "button", className: "primary", onclick: () => busy(create, error, async () => {
    if (topic.value.trim().length < 3) refuse(topic, T`Write what the video is about.`);
    if (!S.languages.length) refuse(languageSlot.querySelector("input"), T`Choose at least one language.`);
    if (!S.platforms.length) refuse(platformSlot.querySelector("input"), T`Choose at least one platform.`);
    const { id } = await api("videos", { channel: channel.id, topic: topic.value.trim(), duration: S.duration, languages: S.languages, platforms: S.platforms, scenes: S.scenes, ...(S.style ? { style: S.style } : {}), providers: S.providers, approve: S.approve ?? GATES.map((x) => x[0]), limit_usd: S.limit });
    topic.value = S.topic = ""; store();
    location.hash = `video/${encodeURIComponent(id)}`;
  }) }, T`Create video`);

  const setup = el("div");
  screen.replaceChildren(el("h1", {}, T`New video`), setup, el("div", { className: "card" },
    el("div", { className: "body" }, field(T`What is the video about?`, topic), groupChoice, channelSlot, el("div", { className: "two" }, languageSlot, platformSlot), styleSlot, el("div", {}, scenes, reasons.map((x) => el("p", { className: "hint reason" }, x))), mediaSlot, artist,
      el("div", {}, el("label", { className: "label", htmlFor: (duration.id = "duration") }, T`Length:`, " ", time), duration),
      el("details", {}, el("summary", {}, T`AIs, approvals and spending`, " ", hint), el("div", { className: "two" },
        el("div", {}, el("div", { className: "pair" }, who("script", T`Script`, "text"), who("translation", T`Translation`, "text"), who("review", T`Review and score`, "text"), who("voice", T`Voice`, "voice")), missingList.map((x) => el("p", { className: "hint" }, x))),
        el("div", {}, approveSlot, el("label", { className: "label", htmlFor: (limit.id = "limit") }, T`Spending limit:`, " ", ceiling), limit)))),
    el("div", { className: "footer dock" }, el("div", {}, total, pace, cost, error), create)));
  channels(); languages(); networks(); approve(); styles(); media(); summary(); setupCard(setup); loadFree();
}

/** What this computer still lacks. It only takes space when something is missing. */
async function setupCard(slot) {
  const v = visit;
  let list; try { list = await api("setup"); } catch { return; }
  if (v !== visit) return;
  const missing = list.filter((x) => x.problem);
  if (!missing.length) return slot.replaceChildren();
  const again = el("button", { type: "button", onclick: async () => { again.disabled = true; again.textContent = T`Checking…`; await reload(); await setupCard(slot); slot.querySelector("button")?.focus(); if (!slot.childElementCount) notify(T`All set. You can create videos.`); } }, T`Check again`);
  slot.replaceChildren(el("section", { className: "card body setup" }, el("h2", {}, T`Before your first video`), el("p", {}, T`${list.length - missing.length} of ${list.length} ready. Install what is missing in the terminal, in the factory's folder:`),
    el("ul", {}, missing.map((x) => el("li", {}, el("strong", {}, known(x.name)), el("p", {}, known(x.problem)), x.command && el("code", {}, x.command), !x.command && x.link && el("a", { href: x.link, target: "_blank", rel: "noreferrer" }, T`Download page`)))),
    el("p", { className: "hint" }, T`After installing a program, close the factory, open a new terminal and run npm start again.`), el("div", {}, again)));
}

// ---------- Channels ----------
function channelsScreen() {
  const groups = activeOnes(), outside = options.groups.flatMap((g) => g.archived ? [{ kind: "groups", id: g.id, name: g.name, hint: T`group and its channels` }] : g.channels.filter((c) => c.archived).map((c) => ({ kind: "channels", id: c.id, name: c.name, hint: T`channel in ${g.name}` })));
  const archiveItem = async (kind, id, name, yes) => {
    try { await api(`${kind}/${encodeURIComponent(id)}/archive`, { archived: yes }); await reload(); channelsScreen(); notify(yes ? T`${name} was archived.` : T`${name} was restored.`, yes ? () => archiveItem(kind, id, name, false) : null); }
    catch (e) { notify(e.message); }
  };
  screen.replaceChildren(
    el("div", { className: "row" }, el("div", {}, el("h1", {}, T`Channels`), el("p", { className: "hint" }, T`The group sets the style. Its channels follow it.`)), el("button", { type: "button", className: "primary", onclick: () => groupDialog() }, T`New group`)),
    ...(groups.length ? groups.map((g) => {
      const swatch = el("span", { className: "swatch", ariaHidden: "true" }), bands = g.colors.slice(0, 4);
      swatch.append(...bands.map((c) => { const b = el("i"); b.style.background = c; return b; }));
      return el("section", { className: "card" },
        el("div", { className: "row group-top" }, swatch, el("div", {}, el("h2", {}, g.name), el("p", { className: "hint" }, g.tone)), el("div", { className: "options" }, el("button", { type: "button", ariaLabel: T`Add channel to ${g.name}`, onclick: () => channelDialog(g) }, T`Add channel`), el("button", { type: "button", className: "quiet", ariaLabel: T`Edit group ${g.name}`, onclick: () => groupDialog(g, archiveItem) }, T`Edit`))),
        el("ul", { className: "channels" }, g.channels.length ? g.channels.map((c) => el("li", {}, el("div", {}, el("h3", {}, c.name), el("p", { className: "hint" }, `${c.languages.map(languageName).join(", ")} · ${c.platforms.map((d) => options.platforms[d]?.name ?? d).join(", ")}${c.style ? ` · ${styleOf(c.style)?.name ?? T`own style`}` : c.tone || c.visual ? ` · ${T`own style`}` : ""}`)), el("div", { className: "options" }, el("a", { className: "button", href: `#kit/${encodeURIComponent(c.id)}`, ariaLabel: T`Launch kit for ${c.name}` }, T`Launch kit`), el("a", { className: "button", href: `#accounts/${encodeURIComponent(c.id)}`, ariaLabel: T`Publishing for ${c.name}` }, T`Publishing`), el("button", { type: "button", className: "quiet", ariaLabel: T`Edit channel ${c.name}`, onclick: () => channelDialog(g, c, archiveItem) }, T`Edit`)))) : el("li", {}, el("p", { className: "hint" }, T`No channels yet.`))));
    }) : [el("div", { className: "card body" }, el("p", {}, T`Create the first group, such as Cooking or Technology, and put your channels in it.`))]),
    ...(outside.length ? [el("details", {}, el("summary", {}, T`Archived (${outside.length})`), el("ul", { className: "channels card" }, outside.map((x) => el("li", {}, el("div", {}, x.name, el("p", { className: "hint" }, x.hint)), el("button", { type: "button", ariaLabel: T`Restore ${x.name}`, onclick: () => archiveItem(x.kind, x.id, x.name, false) }, T`Restore`)))))] : []),
  );
}

/** True while the open form has changes that weren't saved. */
let touched = false;
const canLeave = () => !dialog.open || !touched || confirm(T`Discard your changes?`);
function openDialog(title, fields, saveForm, archive, redraw = channelsScreen) {
  touched = false;
  const error = el("p", { className: "error", role: "alert" }), button = el("button", { type: "submit", className: "primary" }, T`Save`);
  const closeDialog = () => { if (canLeave()) dialog.close(); };
  dialog.replaceChildren(el("form", { noValidate: true, oninput: () => { touched = true; }, onsubmit: (e) => { e.preventDefault(); busy(button, error, async () => { const text = await saveForm(); dialog.close(); await reload(); redraw(); notify(text); }); } },
    el("div", { className: "body" }, el("h2", { id: "dialog-title" }, title), fields, error),
    el("div", { className: "footer" }, archive ? el("div", {}, el("button", { type: "button", className: "quiet", onclick: () => { dialog.close(); archive(); } }, T`Archive`)) : el("div"), el("div", { className: "options" }, el("button", { type: "button", onclick: closeDialog }, T`Cancel`), button))));
  dialog.oncancel = (e) => { e.preventDefault(); closeDialog(); };
  dialog.showModal();
  dialog.querySelector("input[type=text], textarea").focus();
}

/** Fills in the form from an idea. Nothing is saved until the person reviews it. */
function assistant(placeholder, name, group, fill, { route = "suggest", caption = T`Your idea`, help = T`Optional. The AI suggests everything below, and you can change it.`, max = 1000, body = { group }, missing = T`Describe your idea in a few words.` } = {}) {
  const idea = el("textarea", { rows: 2, maxLength: max, placeholder }), error = el("p", { className: "error", role: "alert" }), status = el("p", { className: "hint", role: "status" });
  const go = el("button", { type: "button", onclick: () => busy(go, error, async () => {
    if (idea.value.trim().length < 5) refuse(idea, missing);
    if (name.value.trim() && !confirm(T`Replace what is already filled in?`)) return;
    status.textContent = T`Thinking. This can take a minute.`;
    try { fill(await api(route, { idea: idea.value, ...body })); status.textContent = T`Filled in below. Review it, change what you want and save.`; }
    catch (e) { status.textContent = ""; throw e; }
  }) }, T`Fill in with AI`);
  return el("div", { className: "assistant" }, field(caption, idea, help), el("div", {}, go), status, error);
}

function groupDialog(g, archiveItem) {
  const name = el("input", { type: "text", maxLength: 60, value: g?.name ?? "", placeholder: T`Café` });
  const channels = el("textarea", { rows: 3, placeholder: T`Quick recipes\nWorld kitchen` });
  const tone = el("input", { type: "text", maxLength: 300, value: g?.tone ?? T`clear and direct` });
  const visual = el("textarea", { rows: 3, maxLength: 600, value: g?.visual ?? T`flat shapes, strong colors and simple characters` });
  const rules = el("textarea", { rows: 4, value: g?.rules.join("\n") ?? T`Cite the source of every fact` });
  const colors = (g?.colors.length ? g.colors : ["#FFC93C", "#5A46C8", "#FF6B57", "#16A394", "#1B1B3A"]).map((c, i) => el("input", { type: "color", value: c.toLowerCase(), ariaLabel: T`Color ${i + 1}` }));
  const approve = checkboxes(T`Always require my approval for`, GATES, g?.alwaysApprove ?? []);
  openDialog(g ? T`Edit ${g.name}` : T`New group`, [
    !g && assistant(T`Quick recipes for people who live alone`, name, "", (s) => {
      name.value = s.name; tone.value = s.tone; visual.value = s.visual; rules.value = s.rules.join("\n"); channels.value = s.channels.join("\n");
      colors.forEach((c, i) => { c.value = s.colors[i].toLowerCase(); }); approve.boxes.forEach((b) => { b.checked = s.alwaysApprove.includes(b.value); });
    }),
    field(T`Group name`, name), !g && field(T`Channels in this group`, channels, T`One per line. They start in Portuguese and on YouTube; you can change that later.`),
    field(T`Tone`, tone), field(T`Visual`, visual), el("fieldset", {}, el("legend", {}, T`Colors`), el("div", { className: "colors" }, colors)), field(T`Rules`, rules, T`One per line. The AI follows them all.`), approve,
  ], async () => {
    if (!name.value.trim()) refuse(name, T`Fill in the group name.`);
    const data = { name: name.value, tone: tone.value, visual: visual.value, colors: colors.map((c) => c.value.toUpperCase()), rules: rows(rules.value), alwaysApprove: approve.read() };
    if (g) { await api(`groups/${encodeURIComponent(g.id)}`, data); return T`${name.value.trim()} was updated.`; }
    const list = rows(channels.value).map((n) => ({ name: n, languages: ["pt-BR"], platforms: ["youtube"] }));
    await api("groups", { ...data, channels: list });
    return list.length === 1 ? T`${name.value.trim()} was created with 1 channel.` : T`${name.value.trim()} was created with ${list.length} channels.`;
  }, g && (() => archiveItem("groups", g.id, g.name, true)));
}

function channelDialog(g, c, archiveItem) {
  const name = el("input", { type: "text", maxLength: 60, value: c?.name ?? "", placeholder: T`Quick recipes` });
  const group = el("select", {}, activeOnes().map((x) => el("option", { value: x.id, selected: x.id === g.id }, x.name)));
  const languages = choice(T`Usual languages`, languageItems(), c?.languages ?? ["pt-BR"], { multiple: true }), networks = choice(T`Usual platforms`, platformItems(), c?.platforms ?? ["youtube"], { multiple: true });
  const tone = el("input", { type: "text", maxLength: 300, value: c?.tone ?? "", placeholder: g.tone }), visual = el("textarea", { rows: 3, maxLength: 600, value: c?.visual ?? "", placeholder: g.visual }), rules = el("textarea", { rows: 3, value: c?.rules.join("\n") ?? "" });
  const usual = el("select", {}, el("option", { value: "" }, T`Follow the group, or the look written below`), options.styles.filter((s) => !s.archived || s.id === c?.style).map((s) => el("option", { value: s.id, selected: s.id === c?.style }, s.name)));
  const character = el("textarea", { rows: 3, maxLength: 1000, value: c?.character ?? "", placeholder: T`Lia, about 10 years old, short curly black hair, round glasses, yellow raincoat, red boots` });
  const style = el("details", { open: Boolean(c && (c.tone || c.visual || c.rules.length || c.style || c.character)) }, el("summary", {}, T`Own style`, " ", el("span", { className: "hint" }, T`empty follows the group`)), el("div", { className: "body" }, field(T`Usual style`, usual, T`Each video can use another one.`), field(T`Character`, character, T`Optional. It is drawn once, and every animated scene uses the same drawing.`), field(T`Tone`, tone), field(T`Visual`, visual, T`Used when there is no usual style.`), field(T`Extra rules`, rules, T`One per line. Added to the group's rules.`)));
  openDialog(c ? T`Edit ${c.name}` : T`New channel in ${g.name}`, [
    !c && assistant(T`Only desserts, in under a minute`, name, g.id, (s) => { name.value = s.name; tone.value = s.tone; visual.value = s.visual; rules.value = s.rules.join("\n"); style.open = Boolean(s.tone || s.visual || s.rules.length); }),
    field(T`Channel name`, name), c && field(T`Group`, group), languages, networks,
    style,
  ], async () => {
    if (!name.value.trim()) refuse(name, T`Fill in the channel name.`);
    // The language that was already the original stays first.
    const chosen = languages.read(), before = (c?.languages ?? []).filter((x) => chosen.includes(x));
    await api(c ? `channels/${encodeURIComponent(c.id)}` : "channels", { group: c ? group.value : g.id, name: name.value, languages: [...before, ...chosen.filter((x) => !before.includes(x))], platforms: networks.read(), tone: tone.value, visual: visual.value, rules: rows(rules.value), style: usual.value, character: character.value });
    return c ? T`${name.value.trim()} was updated.` : T`${name.value.trim()} was created.`;
  }, c && (() => archiveItem("channels", c.id, c.name, true)));
}

// ---------- Styles ----------
function stylesScreen() {
  const active = options.styles.filter((s) => !s.archived), outside = options.styles.filter((s) => s.archived), route = (s) => `styles/${encodeURIComponent(s.id)}`;
  const redraw = async () => { await reload(); stylesScreen(); };
  const archiveItem = async (s, yes) => {
    try { await api(`${route(s)}/archive`, { archived: yes }); await redraw(); notify(yes ? T`${s.name} was archived.` : T`${s.name} was restored.`, yes ? () => archiveItem(s, false) : null); } catch (e) { notify(e.message); }
  };
  const card = (s) => {
    const error = el("p", { className: "error", role: "alert" }, s.problem && !s.drawing ? T`The example couldn't be drawn. ${known(s.problem)}` : "");
    const draw = el("button", { type: "button", ariaLabel: s.example ? T`Redraw the example of ${s.name}` : T`Draw the example of ${s.name}`, disabled: s.drawing, onclick: () => busy(draw, error, async () => { await api(`${route(s)}/example`, {}); await redraw(); notify(T`Drawing the example. It takes several minutes, and you can leave this page.`); }) }, s.drawing ? T`Drawing…` : s.example ? T`Redraw example` : T`Draw example`);
    return el("li", { className: "card style" }, pictureOf(s) ? el("img", { className: "sample", src: pictureOf(s), alt: T`Scene drawn in the style ${s.name}` }) : el("div", { className: "sample empty" }, el("p", { className: "hint" }, s.drawing ? T`Drawing the example. It takes several minutes.` : T`No example yet`)),
      el("div", { className: "body" }, el("div", {}, el("h2", {}, s.name), el("p", { className: "hint" }, s.visual), s.credit && el("p", { className: "hint" }, T`Based on:`, " ", /^https:\/\//.test(s.credit) ? el("a", { href: s.credit, target: "_blank", rel: "noreferrer" }, s.credit.replace(/^https:\/\//, "")) : s.credit)), error,
        el("div", { className: "options" }, draw, el("button", { type: "button", ariaLabel: T`Duplicate ${s.name}`, onclick: () => styleDialog({ ...s, id: null, name: T`${s.name} copy`.slice(0, 60) }) }, T`Duplicate`), el("button", { type: "button", className: "quiet", ariaLabel: T`Edit ${s.name}`, onclick: () => styleDialog(s, () => archiveItem(s, true)) }, T`Edit`))));
  };
  screen.replaceChildren(
    el("div", { className: "row" }, el("div", {}, el("h1", {}, T`Styles`), el("p", { className: "hint" }, T`How the scenes are drawn. Choose one for a channel, or only for one video.`)), el("div", { className: "options" }, el("button", { type: "button", onclick: () => styleDialog(null, null, true) }, T`Import style`), el("button", { type: "button", className: "primary", onclick: () => styleDialog() }, T`New style`))),
    active.length ? el("ul", { className: "gallery" }, active.map(card)) : el("div", { className: "card body" }, el("p", {}, T`No styles yet. Create one from an idea, a text or a GitHub link.`)),
    ...(outside.length ? [el("details", {}, el("summary", {}, T`Archived (${outside.length})`), el("ul", { className: "channels card" }, outside.map((s) => el("li", {}, el("div", {}, s.name), el("button", { type: "button", ariaLabel: T`Restore ${s.name}`, onclick: () => archiveItem(s, false) }, T`Restore`)))))] : []));
  // An open form must not be redrawn under the person's hands.
  if (options.styles.some((s) => s.drawing)) { const wait = () => repeatLater(5000, async () => { if (dialog.open) return wait(); const before = JSON.stringify(options.styles); try { await reload(); } catch { return wait(); } if (JSON.stringify(options.styles) !== before) stylesScreen(); else wait(); }); wait(); }
}
function styleDialog(s, archive, importing = false) {
  const existing = s?.id, name = el("input", { type: "text", maxLength: 60, value: s?.name ?? "", placeholder: T`90s anime` });
  const visual = el("textarea", { rows: 3, maxLength: 600, value: s?.visual ?? "", placeholder: T`soft pencil lines, watercolor backgrounds and warm light` });
  const guide = el("textarea", { rows: 10, maxLength: 8000, value: s?.guide ?? "" });
  const ownColors = el("input", { type: "checkbox", checked: Boolean(s?.colors.length), onchange: () => { palette.hidden = !ownColors.checked; } });
  const inputs = (s?.colors.length ? s.colors : ["#FFC93C", "#5A46C8", "#FF6B57", "#16A394", "#1B1B3A"]).map((c, i) => el("input", { type: "color", value: c.toLowerCase(), ariaLabel: T`Color ${i + 1}` }));
  const palette = el("div", { className: "colors", hidden: !ownColors.checked }, inputs);
  let credit = s?.credit ?? "";
  openDialog(existing ? T`Edit ${s.name}` : s ? T`Duplicate style` : importing ? T`Import style` : T`New style`, [
    !s && assistant(importing ? "https://github.com/…" : T`90s anime with soft colors`, name, "", (x) => {
      name.value = x.name; visual.value = x.visual; guide.value = x.guide; credit = x.credit;
      ownColors.checked = x.colors.length > 0; palette.hidden = !x.colors.length; x.colors.forEach((c, i) => { inputs[i].value = c.toLowerCase(); });
    }, { route: "suggest-style", max: 60000, body: {}, ...(importing
      ? { caption: T`Link or text of the style`, help: T`Paste a GitHub link to a .md or .txt file, or to a folder with a STYLE.md. From another site, copy the text and paste it. The AI adapts it.`, missing: T`Paste the link or the text of the style.` }
      : { caption: T`Idea, text or link`, help: T`Write an idea, paste the text of a style you found, or paste a GitHub link to one. The AI adapts it.` }) }),
    field(T`Name`, name), field(T`Look`, visual, T`One or two sentences.`), field(T`Drawing guide`, guide, T`Optional. Lines, light, characters and movement, one subject per paragraph.`),
    el("fieldset", {}, el("legend", {}, T`Colors`), el("label", { className: "check" }, ownColors, T`This style has its own colors`), palette),
  ], async () => {
    if (!name.value.trim()) refuse(name, T`Fill in the name.`);
    if (!visual.value.trim()) refuse(visual, T`Describe the look.`);
    await api(existing ? `styles/${encodeURIComponent(s.id)}` : "styles", { name: name.value, visual: visual.value, guide: guide.value, colors: ownColors.checked ? inputs.map((c) => c.value.toUpperCase()) : [], credit });
    return existing ? T`${name.value.trim()} was updated.` : T`${name.value.trim()} was created.`;
  }, existing && archive, stylesScreen);
}

// ---------- Publishing accounts ----------
const SHORT = { private: T`Private`, unlisted: T`Unlisted`, public: T`Public` };
const VISIBILITY = { private: T`Private: only you`, unlisted: T`Unlisted: anyone with the link`, public: T`Public: everyone` };
async function accountsScreen(id) {
  const v0 = visit, route = `accounts/${encodeURIComponent(id)}`, c = await api(route);
  if (v0 !== visit) return;
  const redraw = async (text) => { await accountsScreen(id); if (v0 === visit) { notify(text); screen.focus(); } };
  const row = (p, name, a) => {
    const where = { platform: p.platform, language: a.language }, error = el("p", { className: "error", role: "alert" }), language = languageName(a.language);
    const connect = el("button", { type: "button", className: a.name ? "" : "primary", disabled: Boolean(p.missing), ariaLabel: a.name ? T`Change the ${name} account for ${language}` : T`Connect the ${name} account for ${language}`, onclick: () => busy(connect, error, async () => { const { url } = await api(`${route}/connect`, where); location.href = url; }) }, a.name ? T`Change account` : T`Connect ${name}`);
    if (!a.name) return el("section", { className: "account" }, el("div", { className: "row" }, el("div", {}, el("h3", {}, language), el("p", { className: "hint" }, T`Not connected`)), connect), error);
    const kids = choice(T`Are these videos made for kids?`, [{ value: "no", name: T`No` }, { value: "yes", name: T`Yes` }], a.kids === null ? [] : [a.kids ? "yes" : "no"]);
    const auto = el("select", {}, el("option", { value: "" }, T`Wait for me to publish`), Object.entries(VISIBILITY).map(([k, t]) => el("option", { value: k, selected: k === a.auto }, T`Publish as ${lower(t)}`)));
    const saveIt = el("button", { type: "button", className: "primary", onclick: () => busy(saveIt, error, async () => {
      if (!kids.read().length) refuse(kids.querySelector("input"), T`Choose yes or no. YouTube requires this answer.`);
      await api(route, { ...where, kids: kids.read()[0] === "yes", auto: auto.value || null }); await redraw(T`${language} was saved.`);
    }) }, T`Save`);
    const off = el("button", { type: "button", className: "quiet", ariaLabel: T`Disconnect ${a.name}`, onclick: () => { if (confirm(T`Disconnect ${a.name}? Published videos stay on ${name}.`)) busy(off, error, async () => { await api(`${route}/disconnect`, where); await redraw(T`${a.name} was disconnected.`); }); } }, T`Disconnect`);
    return el("section", { className: "account" }, el("div", { className: "row" }, el("div", {}, el("h3", {}, language), el("p", { className: "hint" }, T`Connected to ${a.name}`)), el("div", { className: "options" }, connect, off)),
      kids, field(T`When a video is approved`, auto, T`If you skip the publishing approval in a request, this happens without asking you.`), error, el("div", {}, saveIt));
  };
  const byHand = Object.entries(options.platforms).filter(([k, d]) => !c.platforms.some((p) => p.platform === (d.account ?? k))).map(([, d]) => d.name);
  screen.replaceChildren(el("div", {}, el("a", { className: "back", href: "#channels" }, T`Back to channels`), el("h1", {}, T`Publishing: ${c.name}`), el("p", { className: "hint" }, T`Each language can go to its own account.`)),
    ...(c.problem ? [el("p", { className: "error card body", role: "alert" }, known(c.problem))] : []),
    ...c.platforms.map((p) => { const name = options.platforms[p.platform].name; return el("section", { className: "card" }, el("h2", { className: "part" }, listOf(Object.entries(options.platforms).filter(([k, d]) => (d.account ?? k) === p.platform).map(([, d]) => d.name))), p.missing && el("p", { className: "account" }, T`Needs setup: ${known(p.missing)}. The steps are in the README, under "Publish on ${name}".`), p.accounts.map((a) => row(p, name, a))); }),
    el("section", { className: "card body" }, el("h2", {}, listOf(byHand)), el("p", {}, T`Upload these by hand. Each finished video has the file, captions and texts ready to download.`)));
}

// ---------- Launch kit ----------
const copyButton = (text, what, caption = T`Copy`) => el("button", { type: "button", ariaLabel: `${caption}: ${what}`, onclick: async () => { try { await navigator.clipboard.writeText(text); notify(T`Copied: ${what}.`); } catch { notify(T`Couldn't copy. Select the text and copy it.`); } } }, caption);
const drawing = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
/** Turns the drawing into a PNG here in the browser, where an SVG image can't run code or open addresses. */
async function savePng(svg, name) {
  const img = new Image(); img.src = drawing(svg); await img.decode();
  const canvas = el("canvas", { width: img.naturalWidth, height: img.naturalHeight }); canvas.getContext("2d").drawImage(img, 0, 0);
  const url = URL.createObjectURL(await new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error(T`Couldn't create the image.`))), "image/png")));
  el("a", { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
async function kitScreen(id, language = "") {
  const v0 = visit, route = `kits/${encodeURIComponent(id)}`, d = await api(`${route}?language=${encodeURIComponent(language)}`);
  if (v0 !== visit) return;
  const k = d.kit, error = el("p", { className: "error", role: "alert" }), status = el("p", { className: "hint", role: "status" });
  const go = el("button", { type: "button", className: k ? "" : "primary", onclick: () => { if (!k || confirm(T`Create a new kit? The texts and images on this page will be replaced.`)) make(); } }, k ? T`Create another version` : T`Create the kit`);
  const make = () => busy(go, error, async () => {
    status.textContent = T`Writing the texts and drawing the images. This can take a few minutes, and you can leave this page.`;
    try { await api(route, { language: d.language }); } catch (e) { status.textContent = ""; throw e; }
    if (v0 !== visit) return;
    await kitScreen(id, d.language); notify(T`The kit is ready.`); screen.focus();
  });
  const pick = d.languages.length > 1 && choice(T`Language`, d.languages.map((l) => ({ value: l, name: languageName(l) })), [d.language], { changed: ([l]) => { location.hash = `kit/${encodeURIComponent(id)}/${l}`; } });
  const top = el("div", {}, el("a", { className: "back", href: "#channels" }, T`Back to channels`), el("h1", {}, T`Launch kit: ${d.name}`), el("p", { className: "hint" }, T`You open the accounts. What to paste and upload is here.`));
  const maker = el("section", { className: "card body" }, !k && el("p", {}, T`Get names, handles, profile texts, a picture, a cover and ideas for the first videos, for YouTube, TikTok and Instagram.`), pick, el("div", {}, go), status, error);
  const list = (items, what, at = "") => el("ul", { className: "copies" }, items.map((x) => el("li", {}, el("span", {}, at + x), copyButton(x, what))));
  const image = (svg, alt, cssClass, name, help) => { const problem = el("p", { className: "error", role: "alert" }), b = el("button", { type: "button", onclick: () => busy(b, problem, () => savePng(svg, name)) }, T`Download ${lower(alt)}`); return el("div", { className: "fields" }, el("h3", {}, alt), el("img", { className: cssClass, src: drawing(svg), alt: T`${alt} for ${d.name}` }), el("p", { className: "hint" }, help), el("div", {}, b), problem); };
  const platform = ([p, o]) => {
    const name = options.platforms[p].name, problem = el("p", { className: "error", role: "alert" });
    const step = (s) => { const c = el("input", { type: "checkbox", checked: k.done.includes(`${p}/${s.id}`), onchange: async () => { problem.textContent = ""; try { await api(`${route}/step`, { language: d.language, platform: p, step: s.id, done: c.checked }); } catch (e) { c.checked = !c.checked; problem.textContent = e.message; } } }); return el("li", {}, el("label", { className: "check todo" }, c, known(s.text)), s.url && el("a", { href: s.url, target: "_blank", rel: "noreferrer", ariaLabel: T`Open ${name} to create the account` }, T`Open ${name}`)); };
    return el("section", { className: "card body" }, el("h2", {}, name), el("ul", { className: "steps-list" }, o.steps.map(step)), problem,
      el("div", { className: "fields" }, el("h3", {}, p === "youtube" ? T`Description` : T`Bio`), el("p", { className: "quote" }, k.bios[p]), el("div", {}, copyButton(k.bios[p], T`${name} text`, T`Copy text`))),
      p === "youtube" ? el("p", {}, T`Channel created?`, " ", el("a", { href: `#accounts/${encodeURIComponent(id)}` }, T`Connect it to publish from here`), ".") : el("p", { className: "hint" }, T`Videos are uploaded by hand here. Each finished video has its files ready to download.`));
  };
  const start = (topic) => {
    const draft = saved();
    if (draft.topic?.trim() && draft.topic !== topic && !confirm(T`Replace the topic you were writing in New video?`)) return;
    const { languages, platforms, ...rest } = draft;
    localStorage.setItem(DRAFT, JSON.stringify({ ...rest, topic, channel: id })); location.hash = "new";
  };
  screen.replaceChildren(top, ...(k ? [
    el("section", { className: "card body" }, el("h2", {}, T`Name and handle`), el("div", { className: "two" }, el("div", {}, el("h3", {}, T`Names`), list(k.names, T`name`)), el("div", {}, el("h3", {}, T`Handles`), list(k.handles, T`handle`, "@"))), el("p", { className: "hint" }, T`The platform tells you if a handle is taken when you open the account. Pick one that is free on all three.`)),
    el("section", { className: "card body" }, el("h2", {}, T`Images`), el("div", { className: "two" }, image(k.photo, T`Picture`, "photo", `${id}-picture.png`, T`For the three platforms. They crop it to a circle.`), image(k.cover, T`Cover`, "cover", `${id}-cover.png`, T`Only for YouTube. Phones show just the middle.`))),
    ...Object.entries(d.opening).map(platform),
    el("section", { className: "card body" }, el("h2", {}, T`First videos`), el("ul", { className: "copies" }, k.ideas.map((x) => el("li", {}, el("span", {}, x), el("button", { type: "button", ariaLabel: T`Create this video: ${x}`, onclick: () => start(x) }, T`Create`))))),
  ] : []), maker);
  if (d.working) make();
}

// ---------- Videos ----------
const STEPS = { script: T`Script`, translation: T`Translation`, voice: T`Narration`, scenes: T`Scenes`, preview: T`Preview`, generate: T`Final video`, score: T`Score`, files: T`Files` };
const ASKS = { script: T`Check the script`, preview: T`Check the preview`, score: T`Check the final video` };
const CRITERIA = { hook: T`Hook`, clarity: T`Clarity`, visual: T`Visual`, pacing: T`Pacing`, originality: T`Originality` };
const FORMAT = { "16:9": T`landscape`, "9:16": T`portrait` };
const isWorking = (v) => v.active || v.queued;
/** Status in words. "stopped" is a video nobody is working on now, as after closing the terminal. */
function state(v) {
  if (v.status === "ready") return { kind: "good", text: T`Ready` };
  if (v.status === "waiting") return { kind: "waiting", text: ASKS[v.step] ?? T`Waiting for you` };
  if (v.active) return { kind: "", text: T`Working: ${lower(STEPS[v.step])}` };
  if (v.queued) return { kind: "", text: T`In line` };
  if (v.status === "error") return { kind: "bad", text: T`Stopped at ${lower(STEPS[v.step])}` };
  return { kind: "bad", text: T`Stopped` };
}
const badge = (v) => { const e = state(v); return el("span", { className: `badge ${e.kind}` }, e.text); };
/** How long is left, in words. While it works, says until when the person is free. */
function leftText({ status, active, work }) {
  if (status === "running" && active) return work.stops ? T`About ${ahead(work.next)} until your approval, around ${hour(Date.now() + work.next * 1000)}` : T`About ${ahead(work.left)} left, ready around ${hour(Date.now() + work.left * 1000)}`;
  return T`About ${ahead(work.left)} of work left`;
}
const partText = (v) => (v.active && v.step === "scenes" && v.work?.part ? T`${v.work.part.done} of ${v.work.part.total} scenes ready` : null);
const formatDate = (d) => new Date(d).toLocaleString(FORMATS, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
let visit = 0, nextPoll;
/** Repeats the query while the person is on this screen. */
function repeatLater(ms, fn) { const v = visit; clearTimeout(nextPoll); nextPoll = setTimeout(() => { if (v === visit) fn(); }, ms); }
const updateCount = (l) => { const n = l.filter((v) => v.status === "waiting").length; document.querySelector('nav a[href="#videos"] span').textContent = n ? `${T`Videos`} (${n})` : T`Videos`; };

async function videosScreen() {
  const v0 = visit;
  let before = "", lines = new Map();
  const line = (v) => {
    const b = bar(T`Progress`), number = el("strong"), text = el("span", { className: "hint" });
    const set = (x) => { b.set(x.work.percent / 100); number.textContent = percent(x.work.percent / 100); text.textContent = [partText(x), leftText(x)].filter(Boolean).join(" · "); };
    set(v); lines.set(v.id, set);
    return el("div", { className: `progress${v.active ? " live" : ""}` }, el("div", { className: "progress-row" }, b.node, number), text);
  };
  const draw = (list) => {
    const part = (title, l) => l.length ? el("section", { className: "card" }, el("h2", { className: "part" }, title), el("ul", { className: "channels" }, l.map((v) => el("li", { className: "linked" }, el("div", {}, el("h3", {}, el("a", { href: `#video/${encodeURIComponent(v.id)}` }, v.topic)), el("p", { className: "hint" }, `${v.channel} · ${formatDate(v.created)}`)), badge(v), v.work && line(v))))) : null;
    const wait = list.filter((v) => v.status === "waiting"), finished = list.filter((v) => v.status === "ready"), working = list.filter((v) => !wait.includes(v) && !finished.includes(v) && isWorking(v)), stopped = list.filter((v) => ![...wait, ...finished, ...working].includes(v));
    const focused = document.activeElement?.getAttribute("href"); lines = new Map();
    screen.replaceChildren(...[el("h1", {}, T`Videos`), part(T`Waiting for you`, wait), part(T`Stopped halfway`, stopped), part(T`In progress`, working), part(T`Ready`, finished), list.length ? null : el("div", { className: "card body" }, el("p", {}, T`Your videos show up here, from script to finished files.`), el("div", {}, el("button", { type: "button", className: "primary", onclick: () => { location.hash = "new"; } }, T`Create the first video`)))].filter(Boolean));
    if (focused) screen.querySelector(`a[href="${CSS.escape(focused)}"]`)?.focus();
  };
  const refresh = async () => {
    const list = await api("videos"), now = JSON.stringify(list.map(({ work, ...x }) => x));
    if (v0 !== visit) return;
    updateCount(list);
    if (now !== before) { before = now; draw(list); } else for (const v of list) if (v.work) lines.get(v.id)?.(v);
    repeatLater(list.some(isWorking) ? 4000 : 20_000, () => refresh().catch((e) => { notify(e.message); repeatLater(10_000, refresh); }));
  };
  await refresh();
}

/** Everything about making one video: how far it is, how long it takes and what it uses. */
function production(v, alive) {
  const ready = v.status === "ready", working = isWorking(v), b = bar(T`Progress`, "big"), number = el("strong", { className: "number" }), left = el("p", { className: "left" }), then = el("p", { className: "hint" });
  const stateName = { done: T`done`, running: v.active ? T`working` : T`stopped`, waiting: T`waiting for you`, error: T`stopped`, pending: "" };
  const list = el("ol", { className: "steps", ariaLabel: T`Steps` }, v.steps.map((e) => el("li", { className: e.state }, el("span", {}, STEPS[e.step], el("small", {}, [stateName[e.state], v.took[e.step] > 0 && span(v.took[e.step])].filter(Boolean).join(", "))))));

  const p = v.request, text = [p.providers.script, p.providers.review, ...(["code", "auto", "satellite"].includes(p.scenes) ? [p.providers.scenes] : []), ...(p.languages.length > 1 ? [p.providers.translation] : [])], plan = el("section", { className: "card tile" }), money = el("section", { className: "card tile" });
  const drawPlan = (x) => {
    const limit = (name, w) => { if (!w) return null; const m = bar(name); m.set(w.used); return el("div", {}, el("div", { className: "row" }, el("span", {}, name), el("strong", {}, percent(w.used))), m.node, w.resets && el("p", { className: "hint" }, T`Renews ${formatDate(w.resets * 1000)}`)); };
    const rise = (n) => (n < .01 ? T`less than 1%` : percent(n));
    plan.replaceChildren(...[el("h2", {}, T`Claude plan`), limit(T`5-hour limit`, x.plan?.five), limit(T`Weekly limit`, x.plan?.week),
      x.planUsed && el("p", {}, T`This video used about ${rise(x.planUsed.five)} of the 5 hours and ${rise(x.planUsed.week)} of the week.`),
      el("p", { className: "hint" }, x.plan ? T`The limits count everything you do with Claude. Read at ${formatDate(x.plan.at)}.` : T`Shows up the next time Claude is used.`)].filter(Boolean));
  };
  const drawMoney = (x) => {
    const paid = new Set(x.costs.map((c) => c.provider.split("/")[0])), free = [text.includes("codex") && !paid.has("codex") && [NAMES.codex, T`included in your plan`], p.providers.voice.startsWith("edge") && ["Edge", T`free`], ["stock", "auto"].includes(p.scenes) && ["Pexels", T`free`]].filter(Boolean);
    const label = (n) => { const [first, ...rest] = n.split("/"); return [NAMES[first] ?? first, rest.join("/")].filter(Boolean).join(" · "); };
    money.replaceChildren(el("h2", {}, T`Other AIs`), el("p", { className: "sum" }, dollars(x.spent_usd)), el("p", { className: "hint" }, p.limit_usd ? T`spent of the ${dollars(p.limit_usd)} limit` : T`Nothing paid is allowed in this video.`),
      el("ul", { className: "costs" }, [...x.costs.map((c) => [label(c.provider), dollars(c.usd)]), ...free].map(([n, t]) => el("li", {}, el("span", {}, n), el("span", {}, t)))));
  };
  const set = (x) => {
    if (!ready) {
      b.set(x.work.percent / 100); number.textContent = percent(x.work.percent / 100); left.textContent = leftText(x);
      then.textContent = [partText(x), [x.active && x.work.stops && T`Then about ${ahead(x.work.left - x.work.next)} of work until it's ready.`, !x.work.learned && T`First estimate: it gets better with each video.`].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
    }
    if (text.some((n) => n.startsWith("claude-code"))) drawPlan(x);
    drawMoney(x);
  };
  set(v);
  const took = Object.values(v.took).reduce((a, x) => a + x, 0);
  const node = el("section", { className: `card body production${v.active ? " live" : ""}` },
    ready ? el("div", {}, el("h2", {}, T`How it was made`), took > 0 && el("p", { className: "hint" }, T`${span(took)} of work`))
      : el("div", { className: "headline" }, number, el("div", {}, left, then)),
    !ready && b.node, list,
    working && el("div", {}, el("p", {}, v.active ? T`You can leave this page. The work continues while the factory is open in the terminal.` : T`Starts when the video ahead stops or finishes.`), alive));
  return { node, use: el("div", { className: "tiles" }, plan.childNodes.length > 0 && plan, money), set };
}

async function videoScreen(id) {
  const v0 = visit, route = `videos/${encodeURIComponent(id)}`, v = await api(route);
  const file = (...p) => `/api/${route}/files/${p.map(encodeURIComponent).join("/")}`;
  const read = async (...p) => { const r = await fetch(file(...p)); if (!r.ok) throw new Error(T`A file from this video wasn't found.`); return r; };
  const did = (name) => ["done", "waiting"].includes(v.steps.find((e) => e.step === name).state);
  const script = did("script") ? await (await read(`script.${v.request.languages[0]}.json`)).json() : null;
  const ready = v.status === "ready", waitingOnes = v.status === "waiting";
  const texts = ready ? await Promise.all(v.request.platforms.flatMap((d) => v.request.languages.map(async (i) => ({ d, i, title: await (await read("publish", d, i, "title.txt")).text(), description: await (await read("publish", d, i, "description.txt")).text(), notices: rows(await (await read("publish", d, i, "before-publishing.txt")).text()) })))) : [];
  if (v0 !== visit) return;

  const error = el("p", { className: "error", role: "alert" });
  const act = (button, body, action) => busy(button, error, async () => { await body(); if (v0 !== visit) return; notify(action); await videoScreen(id); screen.focus(); });
  const button = (text, action, notice, cssClass = "") => { const b = el("button", { type: "button", className: cssClass, onclick: () => act(b, action, notice) }, text); return b; };
  const formats = [...new Set(v.request.platforms.map((d) => options.platforms[d].format))];
  // The version in the address keeps the browser from showing the old preview after a redo.
  const film = (caption, f, step, ...p) => el("figure", { className: f === "9:16" ? "film tall" : "film" }, el("video", { controls: true, preload: "metadata", playsInline: true, src: `${file(...p)}?v=${encodeURIComponent(v.steps.find((e) => e.step === step).changed)}`, ariaLabel: caption }), el("figcaption", {}, caption));

  /** Change request: says what to change and where. The text is also used for learning. */
  function changeForm() {
    const onlyScript = v.step === "script", text = el("textarea", { rows: 3, maxLength: 4000, placeholder: onlyScript ? T`Start with the question and remove the second scene` : T`Make the number bigger and keep it on screen longer` });
    const where = el("select", {}, el("option", { value: "scenes" }, T`All scenes`), script.scenes.map((c, i) => el("option", { value: `scenes:${c.id}` }, T`Scene ${i + 1}: ${c.line.length > 50 ? `${c.line.slice(0, 50)}…` : c.line}`)), el("option", { value: "script" }, T`The script (redoes everything after it)`));
    const send = button(T`Ask for a change`, async () => {
      if (text.value.trim().length < 3) refuse(text, T`Write what should change.`);
      const [step, scene] = onlyScript ? ["script"] : where.value.split(":");
      await api(`${route}/redo`, { step, scene, correction: text.value.trim() });
    }, T`Change requested.`);
    return el("details", {}, el("summary", {}, T`Ask for a change`), el("div", { className: "fields" }, !onlyScript && field(T`Where`, where), field(T`What to change`, text), el("div", {}, send)));
  }
  /** Publishing one version. Without a connected account, says where to connect. */
  function postView(x) {
    const name = options.platforms[x.platform].name, version = `${name}, ${languageName(x.language)}`;
    if (x.state === "sending") return el("p", { className: "post" }, el("span", { className: "badge" }, T`Publishing now`), " ", alive);
    const watch = x.url && el("a", { href: x.url, target: "_blank", rel: "noreferrer", ariaLabel: T`Watch ${version}` }, T`Watch on ${name}`);
    const send = (body, text, cssClass) => { const problem = el("p", { className: "error", role: "alert" }), b = el("button", { type: "button", className: cssClass, ariaLabel: `${text}: ${version}`, onclick: () => busy(b, problem, async () => { await api(`${route}/publish`, { platform: x.platform, language: x.language, ...body() }); if (v0 !== visit) return; await videoScreen(id); notify(T`Publishing on ${name}.`); screen.focus(); }) }, text); return [b, problem]; };
    const form = (again) => {
      const who = el("select", {}, Object.entries(VISIBILITY).map(([k, t]) => el("option", { value: k }, t))), ai = el("input", { type: "checkbox", checked: x.looksReal });
      return el("details", {}, el("summary", { ariaLabel: `${again ? T`Publish again` : T`Publish`}: ${version}` }, again ? T`Publish again` : T`Publish on ${name}`), el("div", { className: "fields" }, el("p", { className: "hint" }, [T`Goes to ${x.account}.`, again && T`This creates a second video; the first one stays there.`].filter(Boolean).join(" ")), field(T`Who can watch`, who), el("label", { className: "check" }, ai, T`Tell viewers it has AI scenes that look real`), el("div", {}, send(() => ({ visibility: who.value, ai: ai.checked, again }), T`Publish now`, "primary"))));
    };
    if (x.state === "done") return el("div", { className: "post" }, el("p", {}, el("span", { className: "badge good" }, T`Published: ${lower(SHORT[x.visibility] ?? x.visibility)}`), " ", watch), x.detail && el("p", { className: "hint" }, known(x.detail)), x.account && x.configured && form(true));
    const setup = (text) => el("p", { className: "post" }, el("a", { href: `#accounts/${encodeURIComponent(v.request.channel)}` }, text));
    const problem = x.state === "error" && el("p", { className: "error", role: "alert" }, known(x.detail));
    if (!x.account) return el("div", { className: "post" }, problem, setup(T`Connect ${options.platforms[options.platforms[x.platform].account ?? x.platform].name} to publish from here`));
    if (!x.configured) return setup(T`Finish the account settings to publish from here`);
    return el("div", { className: "post" }, watch, problem, x.started ? el("div", {}, send(() => ({}), T`Try again`, "primary")) : form(false));
  }
  const link = (u) => { try { return ["http:", "https:"].includes(new URL(u).protocol) ? el("a", { href: u, target: "_blank", rel: "noreferrer" }, u) : u; } catch { return u; } };
  const scriptView = () => el("div", { className: "fields" }, el("div", {}, el("h3", {}, script.title), el("p", { className: "hint" }, script.description)),
    el("ol", { className: "scenes" }, script.scenes.map((c) => el("li", {}, el("p", {}, c.line), Object.keys(c.screen).length > 0 && el("p", { className: "hint" }, T`On screen: ${Object.values(c.screen).join(" · ")}`), el("details", {}, el("summary", {}, T`What the scene will look like`), el("p", { className: "hint" }, c.visual))))),
    el("div", {}, el("h3", {}, T`Sources`), script.sources.length ? el("ul", { className: "sources" }, script.sources.map((f) => el("li", {}, `${f.claim}: `, link(f.url)))) : el("p", { className: "error" }, T`No sources. Check the facts before approving.`)));
  const scoreView = () => { const n = v.scores.filter((x) => x.author !== "person").at(-1); if (!n) return null; const c = JSON.parse(n.criteria ?? "{}"); return el("div", {}, el("h3", {}, T`Score from the AI reviewer: ${n.score.toLocaleString(FORMATS)}`), el("p", { className: "hint" }, Object.entries(c).map(([k, x]) => `${CRITERIA[k] ?? k} ${x}`).join(" · ")), n.comment && el("ul", { className: "sources" }, rows(n.comment).map((x) => el("li", {}, x)))); };
  const films = () => {
    if (did("generate")) return el("div", { className: "films" }, v.request.languages.flatMap((i) => formats.map((f) => film(`${languageName(i)}, ${FORMAT[f]}`, f, "generate", "final", `${i}-${f.replace(":", "x")}.mp4`))));
    if (did("preview")) return el("div", { className: "films" }, formats.map((f) => film(T`Preview, ${FORMAT[f]}`, f, "preview", "preview", `${f.replace(":", "x")}.mp4`)));
    return null;
  };

  const parts = [], alive = el("p", { className: "hint" }, known(v.progress)), made = production(v, alive);
  if (waitingOnes) {
    const automatic = v.posts.filter((x) => x.auto && x.configured && !x.state), pre = v.forecast, name = { script: T`Approve script`, preview: T`Approve preview`, score: T`Approve video` }[v.step];
    const after = { script: T`Next, the narration and the scenes are made.`, preview: v.request.languages.length * formats.length > 1 ? T`Next, the final videos are rendered.` : T`Next, the final video is rendered.`, score: [T`Next, the files for each platform are prepared.`, automatic.length ? T`Then it is published by itself: ${automatic.map((x) => `${options.platforms[x.platform].name}, ${languageName(x.language)}, ${lower(SHORT[x.auto])}`).join("; ")}.` : T`Nothing is published by itself.`].join(" ") }[v.step];
    parts.push(el("section", { className: "card" }, el("div", { className: "body" }, el("h2", {}, ASKS[v.step]), v.step === "script" ? scriptView() : films(), v.step === "score" && scoreView(), changeForm(),
      pre?.paidCount > 0 && el("p", {}, [T`Paid scenes to generate: ${pre.paidCount}, about ${dollars(pre.usd)}.`, pre.unknown > 0 && T`Scenes with no price known in advance: ${pre.unknown}.`, T`Your spending limit is ${dollars(v.request.limit_usd)}.`].filter(Boolean).join(" ")), error),
      el("div", { className: "footer fixed" }, el("p", { className: "hint" }, after), button(name, () => api(`${route}/approve`, { step: v.step }), T`Approved.`, "primary"))));
  } else if (ready) {
    const copy = (caption, text) => { const b = el("button", { type: "button", onclick: async () => { try { await navigator.clipboard.writeText(text); notify(T`Copied: ${lower(caption)}.`); } catch { notify(T`Couldn't copy. Download the text file.`); } } }, T`Copy ${lower(caption)}`); return b; };
    const score = el("input", { type: "range", min: 0, max: 100, step: 5, value: v.scores.filter((x) => x.author === "person").at(-1)?.score ?? 70, oninput: () => { value.textContent = score.value; } }), value = el("span", {}, score.value), comment = el("input", { type: "text", maxLength: 4000, placeholder: T`The start was gripping, the ending ran long` });
    score.id = "score";
    const unfit = el("p", { className: "error", role: "alert" });
    parts.push(el("section", { className: "card body" }, el("h2", {}, T`Finished videos`), films(), changeForm(), error),
      el("section", { className: "card" }, el("h2", { className: "part" }, T`Files to publish`), el("ul", { className: "channels" }, texts.map((t) => { const posts = v.posts.filter((x) => x.platform === t.d && x.language === t.i), byHand = !posts.some((x) => x.configured || x.state === "done"), name = `${id}-${t.d}-${t.i}`; return el("li", {}, el("div", {}, el("h3", {}, `${options.platforms[t.d].name}, ${languageName(t.i)}`), el("p", {}, t.title), byHand && t.notices.map((x) => el("p", { className: "hint" }, known(x))), posts.map(postView)), el("div", { className: "options" }, el("a", { className: "button", href: file("publish", t.d, t.i, "video.mp4"), download: `${name}.mp4` }, T`Download video`), el("a", { className: "button", href: file("publish", t.d, t.i, "captions.srt"), download: `${name}.srt` }, T`Download captions`), copy(T`Title`, t.title), copy(T`Description text`, t.description))); })),
        v.fits.length > 0 && el("div", { className: "fits" }, el("p", {}, T`The same video also works on:`), el("div", { className: "options" }, v.fits.map((d) => { const n = options.platforms[d].name, b = el("button", { type: "button", ariaLabel: T`Prepare the files for ${n}`, onclick: () => busy(b, unfit, async () => { await api(`${route}/platforms`, { platform: d }); if (v0 !== visit) return; await videoScreen(id); notify(T`The files for ${n} are ready.`); screen.focus(); }) }, n); return b; })), unfit)),
      el("section", { className: "card body" }, el("h2", {}, T`Scores`), scoreView(), el("div", {}, el("label", { className: "label", htmlFor: "score" }, T`Your score:`, " ", value), score), field(T`Comment`, comment, T`Optional. The score helps the factory learn what works on this channel.`), el("div", {}, button(T`Save score`, () => api(`${route}/score`, { score: Number(score.value), comment: comment.value }), T`Score saved.`))));
  } else if (!isWorking(v)) {
    const fail = v.steps.find((e) => e.step === v.step), noBudget = v.status === "error" && /in the limit/.test(fail.detail ?? "");
    const ceiling = el("input", { type: "number", min: 0, max: 1000, step: 1, value: Math.max(1, v.request.limit_usd) });
    parts.push(el("section", { className: "card body" }, el("h2", {}, v.status === "error" ? T`Stopped at ${lower(STEPS[v.step])}` : T`Stopped`), el("p", {}, v.status === "error" ? known((fail.detail ?? "").replace(/ Raise it with: .*/, "")) : T`This video stopped halfway. What was already done is saved.`), noBudget && field(T`New spending limit, in dollars`, ceiling, T`This is the total for this video, including what was already spent.`), error,
      el("div", {}, button(noBudget ? T`Change the limit and resume` : v.status === "error" ? T`Try again` : T`Resume`, async () => { if (noBudget) await api(`${route}/limit`, { usd: Number(ceiling.value.replace(",", ".")) }); await api(`${route}/resume`, {}); }, T`Resuming from where it stopped.`, "primary"))));
  }

  screen.replaceChildren(el("div", {}, el("a", { className: "back", href: "#videos" }, T`Back to videos`), el("div", { className: "row" }, el("h1", {}, v.request.topic), badge(v)), el("p", { className: "hint" }, `${v.channel} · ${v.request.languages.map(languageName).join(", ")} · ${v.request.platforms.map((d) => options.platforms[d].name).join(", ")}`)),
    ...(ready ? [...parts, made.node] : [made.node, ...parts]), made.use,
    ...(script && v.step !== "script" ? [el("details", { className: "card fold" }, el("summary", {}, T`See the script`), scriptView())] : []));

  // While it works, only the progress changes; the whole page is redrawn when the step changes.
  const signature = (x) => [x.step, x.status, x.active, x.queued].join();
  const refresh = async () => {
    try {
      const n = await api(route);
      if (v0 !== visit) return;
      if (signature(n) !== signature(v)) { await videoScreen(id); if (n.status === "waiting" || n.status === "ready") notify(n.status === "ready" ? T`The video is ready.` : `${ASKS[n.step]}.`); return; }
      alive.textContent = known(n.progress) ?? ""; made.set(n);
    } catch (e) { if (v0 !== visit) return; alive.textContent = e.message; }
    repeatLater(3000, refresh);
  };
  if (isWorking(v)) repeatLater(3000, refresh);
  api("videos").then(updateCount, () => {});
}

// ---------- Theme ----------
const THEMES = { cupertino: "Cupertino", midnight: T`Midnight`, aurora: "Aurora", iris: "Iris", blush: T`Blush`, sunrise: T`Sunrise`, mint: T`Mint`, sand: T`Sand`, mono: "Mono", contrast: T`High contrast` };
function appearancePanel() {
  const { theme, mode } = document.documentElement.dataset;
  const set = (change) => { try { localStorage.setItem(APPEARANCE, JSON.stringify({ ...document.documentElement.dataset, ...change })); applyAppearance(); } catch { Object.assign(document.documentElement.dataset, change); } };
  const brightness = choice(T`Brightness`, [{ value: "system", name: T`Same as device` }, { value: "light", name: T`Light` }, { value: "dark", name: T`Dark` }], [mode], { changed: ([v]) => set({ mode: v }) });
  brightness.classList.add("segmented");
  // Each sample carries the theme it shows, so it is painted with that theme's own colors.
  const themes = choice(T`Colors`, Object.entries(THEMES).map(([value, name]) => ({ value, name, sample: value })), [theme], { changed: ([v]) => set({ theme: v }) });
  themes.classList.add("themes");
  document.getElementById("appearance").replaceChildren(
    brightness, themes,
    el("p", { className: "hint" }, T`Saved in this browser. It doesn't change your videos.`));
}
appearancePanel();

// ---------- Navigation ----------
// The fixed texts of index.html.
document.querySelectorAll("nav a").forEach((a) => { a.querySelector("span").textContent = { "#new": T`New video`, "#videos": T`Videos`, "#channels": T`Channels`, "#styles": T`Styles` }[a.hash]; });
document.querySelector("nav").ariaLabel = T`Screens`;
document.querySelector(".header button").textContent = document.getElementById("appearance").ariaLabel = T`Theme`;
document.getElementById("language").ariaLabel = T`Language of the screens`;
async function open(moveFocus = true) {
  const [which, id, extra] = (/^#(channels|styles|videos|video\/(.+)|accounts\/(.+)|kit\/(.+))$/.exec(location.hash)?.[1] ?? "new").split("/"), menu = { video: "videos", accounts: "channels", kit: "channels" }[which] ?? which, v = ++visit;
  document.querySelectorAll("nav a").forEach((a) => (a.hash === `#${menu}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  document.title = `${{ channels: T`Channels`, styles: T`Styles`, videos: T`Videos`, video: T`Video`, accounts: T`Publishing`, kit: T`Launch kit`, new: T`New video` }[which]} · Video Factory`;
  
  if (dialog.open) dialog.close();
  notice.replaceChildren();
  try {
    await reload();
    if (v !== visit) return;
    if (which === "video") await videoScreen(decodeURIComponent(id)); else if (which === "accounts") await accountsScreen(decodeURIComponent(id)); else if (which === "kit") await kitScreen(decodeURIComponent(id), extra); else await { channels: channelsScreen, styles: stylesScreen, videos: videosScreen, new: newVideo }[which]();
    if (!menu.startsWith("video")) api("videos").then(updateCount, () => {});
  }
  catch (e) { screen.replaceChildren(el("p", { className: "error", role: "alert" }, e.message), el("div", {}, el("button", { type: "button", onclick: () => open() }, T`Try again`))); }
  if (moveFocus) screen.focus();
}
/** Leaving with an unsaved form asks first; staying puts the address back. */
let address = location.href;
addEventListener("hashchange", () => {
  if (!canLeave()) { history.pushState(null, "", address); return; }
  address = location.href; open();
});
addEventListener("beforeunload", (e) => { if (dialog.open && touched) e.preventDefault(); });
open(false);
