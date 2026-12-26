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
  if (body) lookAgain(400);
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
  notice.replaceChildren(text, ...(undo ? [el("button", { type: "button", onclick: () => { notice.replaceChildren(); undo(); } }, T`Undo`)] : []));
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
const styleName = (s) => (s.favorite ? `★ ${s.name}` : s.name);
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
/** The styles as cards with their pictures. The chosen one comes first, so it shows without opening the whole list. "first" is how many cards show at once. */
function styleChoice(title, none, chosen, { except = "", first = 6, missing = () => null, changed = () => {} } = {}) {
  const mine = styleOf(chosen), list = [...(mine ? [mine] : []), ...options.styles.filter((s) => !s.archived && s !== mine && s.id !== except)];
  return choice(title, [{ value: "", ...none }, ...list.map((s) => ({ value: s.id, name: styleName(s), picture: pictureOf(s), missing: missing(s) }))], [mine?.id ?? ""], { frames: true, first: Math.max(first, list.findLastIndex((s) => s.favorite) + 2), changed: ([v]) => changed(v) });
}
/** The style of one video: the first card is the channel's own look. */
const videoStyle = (channel, chosen, changed, first) => { const usual = styleOf(channel.style); return styleChoice(T`Style`, { name: T`Same as the channel`, hint: usual?.name ?? T`The look written in it`, picture: pictureOf(usual) }, chosen, { except: channel.style, changed, first }); };
/** The style of the last video, when it was in this channel and can still be chosen. */
const lastStyle = (channel, r) => (channel.id === r.channel && r.style !== channel.style && styleOf(r.style)?.archived === false ? r.style : "");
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
    const f = checkboxes(T`Stop for my approval`, GATES, [...(S.approve ?? options.flow.approve), ...group.alwaysApprove]);
    f.boxes.forEach((c) => { c.disabled = group.alwaysApprove.includes(c.value); c.addEventListener("change", () => { S.approve = f.read(); summary(); }); });
    if (group.alwaysApprove.length) f.append(el("p", { className: "hint" }, T`The group ${group.name} always requires: ${listOf(GATES.filter((p) => group.alwaysApprove.includes(p[0])).map((p) => lower(p[1])))}.`));
    approveSlot.replaceChildren(f);
  };
  // The draft may name a style that was archived since.
  if (S.style && (!styleOf(S.style) || styleOf(S.style).archived)) S.style = "";
  const styles = () => styleSlot.replaceChildren(videoStyle(channel, S.style, (v) => { S.style = v; summary(); }, 5));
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

  // Only what differs from "Who does what" is kept. An AI that left the list gives way to it.
  S.ais = Object.fromEntries(Object.entries(S.ais ?? {}).filter(([k, x]) => aiById(x) && x !== options.flow.ais[k])); delete S.providers;
  const doer = (role) => S.ais[role] ?? options.flow.ais[role], media0 = S.media ??= {}; S.voice ??= "edge";
  const providersNow = () => ({ ...Object.fromEntries(Object.keys(S.ais).map((r) => [r, providerOf(S.ais[r])])), voice: S.voice, ...(S.scenes === "image" || S.scenes === "video" ? { [S.scenes]: S.media[S.scenes] } : {}) });
  const who = (role, name) => {
    const id = `q-${role}`, list = el("select", { id, onchange: () => { if (list.value === options.flow.ais[role]) delete S.ais[role]; else S.ais[role] = list.value; summary(); } }, aisFor(role, doer(role)).flatMap((a) => { const no = unableTo(a, role); return choicesOf(a).filter((x) => x.id === a.id || x.id === doer(role) || (!no && !options.ais.some((o) => o.provider === x.provider))).map((x) => el("option", { value: x.id, selected: x.id === doer(role), disabled: Boolean(no) }, no ? `${x.name} (${lower(no)})` : x.name)); }));
    return [el("label", { htmlFor: id }, name), list];
  };
  const router = options.providers.voice.find((p) => p.name === "openrouter"), voiceList = el("select", { id: "q-voice", onchange: () => voiceChanged() }, el("option", { value: "edge" }, NAMES.edge), router && el("option", { value: "openrouter", disabled: Boolean(router.missing), selected: S.voice.startsWith("openrouter") }, router.missing ? `OpenRouter (${T`unavailable`})` : "OpenRouter"));
  const voiceModel = el("input", { type: "text", className: "full", placeholder: "author/model#voice", ariaLabel: T`OpenRouter model for ${lower(T`Voice`)}`, value: S.voice.split("/").slice(1).join("/"), hidden: S.voice === "edge", oninput: () => voiceChanged() });
  const voiceChanged = () => { voiceModel.hidden = voiceList.value === "edge"; S.voice = voiceList.value === "edge" ? "edge" : `openrouter/${voiceModel.value.trim()}`; summary(); };
  const artist = el("div", { className: "artist" }, who("scenes", T`AI that makes the animation`));
  const missingList = [...new Set(options.providers.voice.filter((p) => p.missing).map((p) => `${NAMES[p.name] ?? p.name}: ${known(p.missing)}`))];
  const mediaSlot = el("div");
  const media = () => {
    artist.hidden = !["code", "satellite"].includes(S.scenes);
    if (S.scenes !== "image" && S.scenes !== "video") return mediaSlot.replaceChildren();
    const role = S.scenes; media0[role] ??= role === "image" ? "openrouter/google/gemini-nano-banana-3" : "openrouter/google/veo-3.1-lite";
    const m = el("input", { type: "text", value: media0[role].replace("openrouter/", ""), oninput: () => { media0[role] = `openrouter/${m.value.trim()}`; summary(); } });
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
    const p = new Set([...(S.approve ?? options.flow.approve), ...group.alwaysApprove]).size;
    const paidOnes = [...new Set(ROLES.filter(([r]) => (r !== "translation" || S.languages.length > 1) && (r !== "scenes" || !artist.hidden)).map(([r]) => aiById(doer(r))))].reduce((x, y) => x + y.limit_usd, 0), most = S.limit + paidOnes;
    hint.textContent = p === 1 ? T`1 stop, up to ${dollars(most)}` : T`${p} stops, up to ${dollars(most)}`;
    const v = ++poll; clearTimeout(wait); clearTimeout(waitPace);
    if (!n) pace.textContent = "";
    else waitPace = setTimeout(async () => {
      try {
        const { total, learned, plan } = await api("time", { channel: channel.id, duration: S.duration, languages: S.languages, platforms: S.platforms, scenes: S.scenes, providers: providersNow() }), five = plan?.five;
        if (v === poll) pace.textContent = [T`Takes about ${ahead(total)}.`, !learned && T`First estimate: it gets better with each video.`, five?.used >= .8 && ROLES.some(([r]) => providerOf(doer(r)).startsWith("claude-code")) && T`Your Claude plan is at ${percent(five.used)} of the 5-hour limit, which renews at ${hour(five.resets * 1000)}.`].filter(Boolean).join(" ");
      } catch { if (v === poll) pace.textContent = ""; }
    }, 300);
    const anyPaid = S.voice !== "edge";
    if (S.scenes === "video" && n) {
      cost.textContent = T`Calculating the price…`;
      wait = setTimeout(async () => {
        let t;
        try { const { usd } = await api("forecast", { video: media0.video, duration: S.duration, formats: f.size }); t = usd === null ? T`This model doesn't say its price in advance.` : [T`Scenes from ${dollars(usd)}.`, usd > S.limit && T`Raise the spending limit to allow it.`].filter(Boolean).join(" "); } catch (e) { t = e.message; }
        if (v === poll) cost.textContent = t;
      }, 400);
    } else if (S.scenes === "image" || anyPaid) cost.textContent = S.limit ? T`The cost shows up after each use, up to the spending limit.` : T`Raise the spending limit to allow paid use.`;
    else if (paidOnes) cost.textContent = T`The AIs you chose may spend up to ${dollars(paidOnes)} in this video.`;
    else cost.textContent = T`No charge per use. It counts toward your AI plan's limit.`;
    store();
  }

  const create = el("button", { type: "button", className: "primary", onclick: () => busy(create, error, async () => {
    if (topic.value.trim().length < 3) refuse(topic, T`Write what the video is about.`);
    if (!S.languages.length) refuse(languageSlot.querySelector("input"), T`Choose at least one language.`);
    if (!S.platforms.length) refuse(platformSlot.querySelector("input"), T`Choose at least one platform.`);
    const { id } = await api("videos", { channel: channel.id, topic: topic.value.trim(), duration: S.duration, languages: S.languages, platforms: S.platforms, scenes: S.scenes, ...(S.style ? { style: S.style } : {}), providers: providersNow(), approve: S.approve ?? options.flow.approve, limit_usd: S.limit });
    topic.value = S.topic = ""; store();
    location.hash = `video/${encodeURIComponent(id)}`;
  }) }, T`Create video`);

  const setup = el("div");
  screen.replaceChildren(el("h1", {}, T`New video`), setup, el("div", { className: "card" },
    el("div", { className: "body" }, field(T`What is the video about?`, topic), groupChoice, channelSlot, el("div", { className: "two" }, languageSlot, platformSlot), styleSlot, el("div", {}, scenes, reasons.map((x) => el("p", { className: "hint reason" }, x))), mediaSlot, artist,
      el("div", {}, el("label", { className: "label", htmlFor: (duration.id = "duration") }, T`Length:`, " ", time), duration),
      el("details", {}, el("summary", {}, T`AIs, approvals and spending`, " ", hint), el("div", { className: "two" },
        el("div", {}, el("div", { className: "pair" }, who("script", T`Script`), who("translation", T`Translation`), who("review", T`Review and score`), el("label", { htmlFor: "q-voice" }, T`Voice`), voiceList, voiceModel), el("p", { className: "hint" }, T`The list comes from the AIs screen.`, " ", el("a", { href: "#ais/list" }, T`Register another`)), missingList.map((x) => el("p", { className: "hint" }, x))),
        el("div", {}, approveSlot, el("label", { className: "label", htmlFor: (limit.id = "limit") }, T`Spending limit:`, " ", ceiling), limit)))),
    el("div", { className: "footer dock" }, el("div", {}, total, pace, cost, error), create)));
  channels(); languages(); networks(); approve(); styles(); media(); summary(); setupCard(setup);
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

// ---------- AIs ----------
const SOURCES = {
  "claude-code": { name: "Claude", hint: T`Uses the plan on this computer`, color: "#B4502F", login: "claude auth login", models: [["", T`Automatic`], ["opus", "Opus"], ["sonnet", "Sonnet"], ["haiku", "Haiku"]] },
  codex: { name: "Codex", hint: T`Uses your ChatGPT plan`, color: "#0B7A5E", login: "codex login", models: [["", T`Automatic`]] },
  openrouter: { name: "OpenRouter", hint: T`Hundreds of models, free and paid`, color: "#5A46C8" },
};
const FACES = ["#A3356B", "#2B6CB0", "#8A5A00", "#5A46C8", "#4C6B1F"], BEST_FREE = "openrouter/best:free";
const splitAi = (provider) => { const [from, ...rest] = provider.split("/"); return { from, model: rest.join("/") }; };
const aiName = (a) => (a.name === "Best free" ? T`Best free` : a.name);
/** A choice is the id of an AI, or that id and a model, such as "claude:haiku". */
const aiById = (choice) => options.ais.find((a) => a.id === String(choice).split(":")[0]);
const choicesOf = (a) => [{ id: a.id, name: aiName(a), provider: a.provider }, ...a.models.map((m) => ({ id: `${a.id}:${m.id}`, name: `${aiName(a)} ${m.name}`, provider: `${a.provider}/${m.id}` }))];
const providerOf = (choice) => { const a = aiById(choice), model = String(choice).split(":")[1]; return a && (model ? `${a.provider}/${model}` : a.provider); };
/** What to call an AI, even one that left the list. */
function faceOf(provider) {
  const a = options.ais.find((x) => x.provider === provider), { from, model } = splitAi(provider), base = !a && model && options.ais.find((x) => x.provider === from), name = a ? aiName(a) : base ? `${aiName(base)} ${base.models.find((m) => m.id === model)?.name ?? model}` : model || (SOURCES[from]?.name ?? from);
  return { name, color: from === "openrouter" ? FACES[[...(a?.id ?? name)].reduce((n, c) => n + c.charCodeAt(0), 0) % FACES.length] : SOURCES[from]?.color ?? FACES[0] };
}
function face(provider, label) { const { name: own, color } = faceOf(provider), name = label ?? own, e = el("span", { className: "face", ariaHidden: "true" }, (/[\p{L}\p{N}]/u.exec(name)?.[0] ?? "?").toUpperCase()); e.style.setProperty("--c", color); return e; }
const aiChip = (provider) => el("span", { className: "who" }, face(provider), el("span", {}, faceOf(provider).name));
const aiHint = (a) => (a.paid ? T`Paid, up to ${dollars(a.limit_usd)} per video` : splitAi(a.provider).from === "openrouter" ? T`Free` : SOURCES[splitAi(a.provider).from].models.find(([m]) => m && m === splitAi(a.provider).model)?.[1] ?? T`In your plan`);
/** The two kinds of job. An AI without a kind does both. */
const KIND_OF = { script: "text", translation: "text", scenes: "video", review: "video" };
const fits = (a, role) => !a.kind || !role || a.kind === KIND_OF[role];
/** The AIs to offer in a step. The one already there stays, even if it was kept for something else later. */
const aisFor = (role, now) => options.ais.filter((a) => fits(a, role) || a.id === aiById(now)?.id);
/** Why an AI can't do a step, or null. Writing again uses the facts already found, so it needs no web search. */
const unableTo = (a, role) => (!fits(a, role) ? T`Kept for another kind of job` : a.problem ? T`Needs setup` : role === "review" && a.sees === false ? T`Can't see pictures` : role === "script" && a.paidSearch && !a.limit_usd ? T`Needs a limit for web search` : null);
/** A card to choose from. items: [{value, name, hint, face, picture, off, price}]. */
function cards(title, items, value, changed, { pictures = false, more = null } = {}) {
  const name = `e${++serial}`;
  return el("fieldset", { className: pictures ? "pics" : "" }, el("legend", {}, title), el("div", { className: `opts${more ? " more-room" : ""}` }, items.map((i) => el("label", { className: "opt" },
    el("input", { type: "radio", name, value: i.value, checked: i.value === value, disabled: Boolean(i.off), onchange: () => changed(i.value) }), i.face, pictures && (i.picture ? el("img", { src: i.picture, alt: "", loading: "lazy" }) : el("span", { className: "blank" })), el("span", {}, el("b", {}, i.name), (i.off || i.hint) && el("small", {}, i.off || i.hint), i.price))), more));
}
/** The registered AIs, and a way to register one more and come back. "here" says what to do with the new one. */
const aiCards = (title, choice, changed, { role, hint = aiHint, here }) => cards(title, aisFor(role, choice).map((a) => ({ value: a.id, name: aiName(a), hint: hint(a), off: unableTo(a, role), face: face(a.provider) })), aiById(choice)?.id, changed, {
  more: el("button", { type: "button", className: "opt add", onclick: () => { comeBack = { hash: location.hash, use: here }; location.hash = "ais/list"; } }, iconOf("plus"), T`Register another`),
});
/** Where to return after registering an AI from another screen. "model" is the one to register, and "edit" one of the list to change instead. */
let comeBack = null;
/** A script made in a test, to be brought in on the Queue screen. */
let ready = null;

const MODEL_HINTS = [[/opus/, T`Most careful, uses more`], [/sonnet/, T`Balanced`], [/haiku/, T`Faster, uses less`], [/luna|mini/, T`Faster, for simple tasks`]];
/** The models of the chosen AI, when it has any to choose from. */
function modelCards(choice, changed) {
  const a = aiById(choice); if (!a?.models.length) return null;
  return el("div", { className: "model" }, cards(T`${aiName(a)} model`, [{ value: a.id, name: T`Automatic`, hint: T`default` }, ...a.models.map((m) => ({ value: `${a.id}:${m.id}`, name: m.name, hint: MODEL_HINTS.find(([x]) => x.test(m.id))?.[1] }))], choice, changed),
    el("p", { className: "hint" }, splitAi(a.provider).from === "codex" ? T`Only the models your ChatGPT account offers.` : T`Automatic is the model your Claude already uses.`));
}
/** The parts of the AIs screen. */
const aiParts = (now) => el("div", { className: "seg", role: "navigation", ariaLabel: T`Parts of the AIs screen` }, [["ais", T`By job`], ["ais/list", T`Registered`], ["ais/test", T`Test`]].map(([hash, name]) => el("a", { href: `#${hash}`, "aria-current": hash === now ? "page" : null }, name)));

/** What each test asks, the same for every AI. The languages are the ones the factory narrates. */
const TEST_LANGUAGE = locale.startsWith("pt") ? "pt-BR" : locale.startsWith("es") ? "es-MX" : "en-US";
const TESTS = {
  translation: { name: T`Translation`, hint: TEST_LANGUAGE === "en-US" ? T`Into Spanish` : T`Into English`, use: T`Use for the translations`, minutes: 2, about: T`Translate three lines with numbers and a name that can't change.` },
  review: { name: T`Review`, hint: T`Find 3 mistakes`, use: T`Use for the reviews`, minutes: 1, about: T`Look at five frames of a video, three of them with a mistake put there on purpose, and say what is wrong.` },
};
const FLAWS = { contrast: T`Text hard to read`, overlap: T`Things on top of each other`, cut: T`Something cut at the edge`, other: T`Problem in the drawing` }, LOST = { number: T`A number changed`, name: T`A name changed`, language: T`A line wasn't translated` };
function verdictText(v) {
  if (v.code === "kept") return v.ok ? T`Numbers and names kept` : v.lost.map((x) => LOST[x]).join(", ");
  return v.extra ? T`Found ${v.found} of ${v.of}, and ${v.extra} that isn't there` : T`Found ${v.found} of ${v.of}`;
}
/** Kept while the page is open, so going to register an AI doesn't lose it. */
const bench = { job: "text", ais: null };
/** The four tests. Texts and scenes answer the person's own request; the other two use a ready example, which has a right answer to check. */
async function testScreen() {
  const slot = el("div", { className: "stack" }), kinds = cards(T`What to test`, [{ value: "text", name: T`Text`, hint: T`Scripts from your request` }, { value: "media", name: T`Picture and video`, hint: T`Scenes from your request` }, ...Object.entries(TESTS).map(([value, t]) => ({ value, name: t.name, hint: t.hint }))], bench.job, (job) => { bench.job = job; fill(); });
  const fill = () => { clearTimeout(nextPoll); const mine = bench.job; (TESTS[mine] ? benchPart(slot, () => mine === bench.job) : labPart(slot, mine, () => mine === bench.job)).catch((e) => slot.replaceChildren(el("p", { className: "error", role: "alert" }, e.message))); };
  screen.replaceChildren(el("div", {}, el("h1", {}, T`AIs`), el("p", { className: "hint" }, T`Make one request and compare the answers side by side.`)), aiParts("ais/test"), kinds, slot);
  fill();
}
const fact = (name, value, kind) => el("div", {}, el("dt", {}, name), el("dd", { className: kind }, value));
const tookText = (s) => (s < 120 ? `${s} s` : `${Math.round(s / 60)} min`), paidText = (x) => (x.usd ? x.usd < .01 ? T`less than ${dollars(.01)}` : dollars(x.usd) : splitAi(x.provider).from === "openrouter" ? T`Free` : T`In your plan`);
async function benchPart(slot, here) {
  const v0 = visit; let results = await api("tests"); if (v0 !== visit || !here()) return;
  const error = el("p", { className: "error", role: "alert" }), form = el("div", { className: "bench" }), outcome = el("section", { className: "card" }), total = el("strong"), cost = el("p", { className: "hint" }), said = el("p", { className: "sr-only", role: "status" });
  const canTest = (a) => (a.problem ? T`Needs setup` : bench.job === "review" && a.sees === false ? T`Can't see pictures` : null), picked = () => options.ais.filter((a) => bench.ais.has(a.id) && !canTest(a)), isBusy = () => results[bench.job].some((x) => x.state === "working");
  bench.ais ??= new Set(options.ais.filter((a) => !a.problem && !a.paid).map((a) => a.id));
  const send = (ids) => async () => { results = await api("tests", { job: bench.job, ais: ids, language: TEST_LANGUAGE }); summary(); show(); watch(); };
  const go = el("button", { type: "button", className: "primary", onclick: () => busy(go, error, send(picked().map((a) => a.id))).finally(summary) });
  const watch = () => { if (Object.values(results).flat().some((x) => x.state === "working")) repeatLater(3000, async () => {
    const before = JSON.stringify(results[bench.job]), wasBusy = isBusy();
    try { results = await api("tests"); } catch { return watch(); }
    if (v0 !== visit || !here()) return;
    if (JSON.stringify(results[bench.job]) !== before) { show(); summary(); if (wasBusy && !isBusy()) said.textContent = T`The test is done.`; }
    watch();
  }); };
  function summary() {
    const l = picked(), t = TESTS[bench.job], paid = l.filter((a) => a.paid), plan = l.some((a) => splitAi(a.provider).from !== "openrouter");
    total.textContent = `${l.length === 1 ? T`1 AI` : T`${l.length} AIs`} · ${T`about ${t.minutes * Math.ceil(l.length / 3)} min`}`;
    if (!l.length) total.textContent = T`Choose at least one AI`;
    cost.textContent = [plan && T`Counts toward your plan's limit.`, paid.length ? T`${listOf(paid.map(aiName))}: charged by OpenRouter.` : T`No charge.`].filter(Boolean).join(" ");
    go.textContent = isBusy() ? T`Testing…` : results[bench.job].length ? T`Test again` : T`Test`; go.disabled = !l.length || isBusy();
  }
  function fields() {
    form.replaceChildren(el("details", { className: "sample-of" }, el("summary", {}, el("span", {}, el("b", {}, T`Ready example:`), " ", T`why ice floats`), el("span", { className: "see" }, T`See`)), el("p", {}, TESTS[bench.job].about)),
      el("fieldset", {}, el("legend", {}, T`Which AIs`), el("div", { className: "opts" }, options.ais.map((a) => el("label", { className: "opt" },
        el("input", { type: "checkbox", checked: bench.ais.has(a.id) && !canTest(a), disabled: Boolean(canTest(a)), onchange: (e) => { if (e.target.checked) bench.ais.add(a.id); else bench.ais.delete(a.id); summary(); } }), face(a.provider), el("span", {}, el("b", {}, aiName(a)), el("small", {}, canTest(a) ?? aiHint(a))), el("i", { className: "mark" }, iconOf("check")))))));
    summary();
  }
  function card(x) {
    const a = aiById(x.ai), who = el("div", {}, aiChip(x.provider)); if (!a) return null;
    if (x.state === "working") return el("li", { className: "tested" }, who, el("div", { className: "made-by wait" }, el("span", { className: "spin", ariaHidden: "true" }), T`Working…`));
    const wrong = el("p", { className: "error", role: "alert" });
    if (x.state === "error") { const again = el("button", { type: "button", disabled: Boolean(canTest(a)), onclick: () => busy(again, wrong, send([a.id])) }, T`Try again`); return el("li", { className: "tested" }, who, el("div", { className: "made-by wait" }, known(x.detail)), wrong, again); }
    const inUse = providerOf(options.flow.ais[bench.job]) === a.provider, off = unableTo(a, bench.job), t = TESTS[bench.job];
    const use = el("button", { type: "button", disabled: inUse || Boolean(off), onclick: () => busy(use, wrong, async () => {
      const was = options.flow.chosen[bench.job] ? options.flow.ais[bench.job] : "", put = async (id) => { await api("flow", { ais: { [job]: id } }); await reload(); if (v0 === visit) show(); }, job = bench.job;
      await put(a.id); notify(T`${aiName(a)} now does this step in the next videos.`, () => put(was).catch((e) => notify(e.message)));
    }) }, inUse ? T`In use` : t.use);
    return el("li", { className: `tested${inUse ? " on" : ""}` }, who,
      el("div", { className: "made-by lines" }, x.lines.length ? x.lines.map((l, i) => el("p", { className: bench.job !== "review" && !i ? "name" : null }, bench.job === "review" ? T`Frame ${l.slice(0, l.indexOf("."))}: ${l.slice(l.indexOf(".") + 2)}` : l)) : el("p", {}, T`It found no mistakes.`)),
      el("dl", {}, fact(T`Check`, verdictText(x.verdict), x.verdict.ok ? "ok" : "no"), fact(T`Time`, tookText(x.seconds)), fact(T`Cost`, paidText(x))),
      el("div", {}, use, off && !inUse && el("p", { className: "hint" }, off), wrong));
  }
  function show() {
    const l = results[bench.job]; outcome.hidden = !l.length;
    outcome.replaceChildren(el("h2", { className: "part" }, T`Result: ${lower(TESTS[bench.job].name)}`), el("ul", { className: "tests" }, l.map(card).filter(Boolean)));
  }
  slot.replaceChildren(el("section", { className: "card" }, el("h2", { className: "part" }, T`Test the AIs`), el("p", { className: "hint bench-intro" }, T`They all get the same request. No video is created and nothing is published.`), form, el("div", { className: "footer" }, el("div", {}, total, cost, error), go)), outcome, said);
  fields(); show(); watch();
}

function aisScreen(part) {
  if (part !== "list") return part === "test" ? testScreen() : jobsScreen();
  const v0 = visit, back = comeBack; comeBack = null;
  let list = options.ais, form = back ? back.edit ?? "new" : null, models = null;
  const leave = () => { location.hash = back.hash; };
  const update = async () => { list = options.ais = await api("ais"); if (v0 === visit && !form) draw(); };
  const uses = (a, kind) => ROLES.filter(([r]) => KIND_OF[r] === kind && aiById(options.flow.ais[r])?.id === a.id).map(([, n]) => lower(n));
  let group = null;
  const loadModels = async (fresh) => { models = await api("free-models", fresh ? {} : undefined); return models; };

  function editor(a) {
    const at = a ? splitAi(a.provider) : { from: "openrouter", model: back?.model ?? "best:free" }, error = el("p", { className: "error", role: "alert" }), status = el("span", { className: "hint", role: "status" });
    const routerProblem = options.providers.text.find((x) => x.name === "openrouter").missing;
    let from = at.from, named = Boolean(a);
    const name = el("input", { type: "text", maxLength: 40, value: a ? aiName(a) : "", oninput: () => { named = true; } }), model = el("select", { onchange: () => { suggestName(); money(); } }), slot = el("div"), about = el("p", { className: "hint" });
    const limit = el("select"), limitField = el("div"), makeDefault = el("input", { type: "checkbox", role: "switch" });
    const free = () => from === "openrouter" && (model.value === "best:free" || model.value.endsWith(":free"));
    const suggestName = () => { if (named) return; const text = model.selectedOptions[0]?.dataset.name ?? ""; name.value = from === "openrouter" ? text : [SOURCES[from].name, model.value && text].filter(Boolean).join(" "); };
    const money = () => {
      limitField.hidden = refresh.hidden = from !== "openrouter"; if (limitField.hidden) return;
      const now = Number(limit.value || a?.limit_usd || 0), values = [...new Set([...(free() ? [0] : []), 1, 3, 5, 10, ...(now ? [now] : [])])].sort((x, y) => x - y);
      limit.replaceChildren(...values.map((x) => el("option", { value: x, selected: x === now }, x ? dollars(x) : T`Nothing`)));
      limitField.replaceChildren(field(free() ? T`Web search, up to, per video` : T`Spend up to, per video`, limit));
      about.textContent = routerProblem ? known(routerProblem) : [free() && T`The model is free. OpenRouter only charges for the web search a script needs.`, T`Uses the OpenRouter key in the .env file, on this computer. It never shows on this screen.`].filter(Boolean).join(" ");
    };
    const fillModels = async (fresh) => {
      const item = (value, text, short = text) => el("option", { value, selected: value === at.model, "data-name": short }, text); about.textContent = "";
      if (from !== "openrouter") model.replaceChildren(...SOURCES[from].models.map(([v, n]) => item(v, n)));
      else {
        model.replaceChildren(item("best:free", T`Best free of the day`, T`Best free`), ...(at.model && at.model !== "best:free" ? [item(at.model, at.model)] : []));
        try {
          const m = models && !fresh ? models : await loadModels(fresh);
          if (from !== "openrouter") return;
          const score = (x) => [x.drawing && T`drawing ${number(x.drawing)}`, x.intelligence !== null && T`intelligence ${number(x.intelligence)}`].filter(Boolean).join(", ") || T`no score`, kept = model.value || at.model;
          const known = [...m.models, ...m.paid].some((x) => x.id === kept);
          model.replaceChildren(item("best:free", T`Best free of the day`, T`Best free`), ...(kept && kept !== "best:free" && !known ? [item(kept, kept)] : []), el("optgroup", { label: T`Free` }, m.models.map((x) => item(x.id, `${x.name} (${score(x)})`, x.name))), el("optgroup", { label: T`Paid, price per million tokens written` }, m.paid.map((x) => item(x.id, `${x.name} (${dollars(x.writes)})`, x.name))));
          model.value = kept;
        } catch { status.textContent = T`Couldn't update the list. Try again in a moment.`; }
      }
      suggestName(); money();
    };
    const source = !a && cards(T`Where it comes from`, Object.entries(SOURCES).map(([k, s]) => ({ value: k, name: s.name, hint: s.hint, face: face(k) })), from, (k) => { from = k; at.model = k === "openrouter" ? "best:free" : ""; fillModels(); });
    let kind = a?.kind ?? "both"; const only = a?.isDefault && T`The default AI does every job`;
    const purpose = cards(T`What it is for`, [{ value: "text", name: T`Text`, hint: T`Script and translation`, off: only }, { value: "video", name: T`Video`, hint: T`Drawing of the scenes and review`, off: only }, { value: "both", name: T`Both`, hint: T`Shows up in the two lists` }], kind, (k) => { kind = k; });
    const { from: origin } = at, sees = () => { const m = model.value; return from !== "openrouter" || m === "best:free" ? true : [...(models?.models ?? []), ...(models?.paid ?? [])].find((x) => x.id === m)?.sees ?? null; };
    const send = el("button", { type: "button", className: "primary", onclick: () => busy(send, error, async () => {
      if (!name.value.trim()) refuse(name, T`Write a name.`);
      const body = { name: a?.name === "Best free" && name.value === aiName(a) ? a.name : name.value, provider: [from, model.value].filter(Boolean).join("/"), limit_usd: from === "openrouter" ? Number(limit.value) : 0, sees: sees(), kind, ...(makeDefault.checked ? { isDefault: true } : {}) };
      send.textContent = T`Testing…`;
      try {
        const { id } = await api(a ? `ais/${a.id}` : "ais", body), text = a ? T`${name.value.trim()} was updated.` : T`${name.value.trim()} is registered and working.`;
        await reload(); if (v0 !== visit) return;
        if (back) { await back.use?.(id); leave(); setTimeout(() => notify(text), 300); return; }
        form = null; await update(); notify(text); screen.querySelector(`[data-ai$=" ${id}"]`)?.focus();
      } finally { send.textContent = label; }
    }) }), label = a ? T`Save` : T`Test and register`; send.textContent = label;
    const close = () => { if (back && !a) return leave(); form = null; draw(); screen.querySelector(a ? `[data-ai="${group} ${a.id}"]` : "[data-key=add]")?.focus(); };
    const test = a && el("button", { type: "button", onclick: () => busy(test, error, async () => { status.textContent = T`Testing…`; try { await api(`ais/${a.id}/test`, {}); status.textContent = ""; notify(T`${aiName(a)} answered. It is working.`); } finally { status.textContent = ""; api("ais").then((l) => { options.ais = l; }, () => {}); } }) }, T`Test`);
    const out = a && !a.isDefault && el("button", { type: "button", className: "quiet", onclick: () => busy(out, error, async () => {
      const put = async (removed) => { await api(`ais/${a.id}/remove`, { removed }); await reload(); form = null; await update(); };
      await put(true); notify(T`${aiName(a)} left the list. What it did goes back to ${aiName(options.ais.find((x) => x.isDefault))}.`, () => put(false).catch((e) => notify(e.message)));
    }) }, T`Take off the list`);
    const refresh = el("button", { type: "button", className: "link", onclick: () => busy(refresh, error, async () => { status.textContent = T`Updating…`; await fillModels(true); if (status.textContent === T`Updating…`) status.textContent = T`List updated at ${hour(Date.now())}.`; }) }, T`Update list`);
    slot.append(field(T`Model`, model)); fillModels();
    const node = el("div", { className: "ai-form" }, a?.problem && el("p", { className: "error" }, known(a.problem), " ", SOURCES[origin].login && el("span", {}, T`In the terminal, run:`, " ", el("code", {}, SOURCES[origin].login))), purpose, source, el("div", { className: "twin" }, slot, field(T`Name on the list`, name), limitField), about,
      a && !a.isDefault && el("label", { className: "switch" }, el("span", {}, T`Use as the default`, el("small", {}, T`For the steps you didn't change`)), makeDefault), error,
      el("div", { className: "foot" }, el("div", { className: "left-side" }, out, !routerProblem && refresh, status), !a && el("button", { type: "button", onclick: close }, T`Cancel`), test, send));
    return node;
  }
  /** The models that make a picture or a video aren't on this list: they are chosen by job. */
  function mediaRow() {
    const s = saved().scenes;
    return el("li", {}, el("a", { className: "head", href: "#ais", onclick: () => { openJob = "media"; } }, el("span", { className: "ic" }, drawIcon(STATIONS.preview.icon)), el("span", {}, el("b", {}, T`Pictures and videos made by AI`), el("span", { className: "what" }, T`Optional. OpenRouter charges for them`)), el("span", { className: "ai-state" }, s === "image" ? T`AI images` : s === "video" ? T`AI video` : T`Off`), iconOf("next")));
  }
  function draw() {
    const open = form && form !== "new" ? form : null;
    if (open && !group) group = list.find((a) => a.id === open)?.kind ?? "text";
    screen.replaceChildren(...[back && el("a", { className: "back", href: back.hash }, T`Back`),
      el("div", { className: "row" }, el("div", {}, el("h1", {}, T`AIs`), el("p", { className: "hint" }, T`The ones on this list can be chosen in each step.`)), form !== "new" && el("button", { type: "button", className: "primary", "data-key": "add", onclick: () => { form = "new"; draw(); screen.querySelector(".ai-form input:checked").focus(); } }, T`Register AI`)), !back && aiParts("ais/list"),
      form === "new" && el("section", { className: "card" }, el("h2", { className: "part" }, T`Register AI`), editor(null)),
      [["text", T`Text`, T`They write the script and translate.`], ["video", T`Video`, T`They draw the scenes and review the video.`]].map(([kind, title, about]) => { const l = list.filter((a) => !a.kind || a.kind === kind); return el("section", { className: "card" }, el("div", { className: "part" }, el("h2", {}, title), el("p", { className: "hint" }, about)), el("ul", { className: "flow" }, l.map((a) => {
        const { from, model } = splitAi(a.provider), u = uses(a, kind), here = open === a.id && group === kind, name = SOURCES[from].models?.find(([m]) => m === model)?.[1] ?? (a.provider === BEST_FREE ? T`Best free of the day` : model);
        return el("li", {}, el("button", { type: "button", className: "head", "data-ai": `${kind} ${a.id}`, ariaExpanded: String(here), onclick: () => { form = here ? null : a.id; group = kind; draw(); screen.querySelector(`[data-ai="${kind} ${a.id}"]`).focus(); } }, face(a.provider),
          el("span", {}, el("b", {}, aiName(a), a.isDefault && el("span", { className: "tag" }, T`Default`)), el("span", { className: "what" }, [SOURCES[from].name, name, u.length ? T`does ${listOf(u)}` : T`not in use now`].filter(Boolean).join(" · "))),
          el("span", { className: `ai-state ${a.problem ? "no" : "ok"}` }, iconOf(a.problem ? "alert" : "check"), a.problem ? T`Needs setup` : T`Ready to use`), iconOf("down")), here && editor(a));
      }), kind === "video" && mediaRow())); })].flat().filter(Boolean));
  }
  draw(); if (back) screen.querySelector(".ai-form input:checked")?.focus();
  update().catch(() => {});
}

// ---------- Who does what ----------
const ROLES = [["script", T`Script`], ["translation", T`Translation`], ["scenes", T`Scenes`], ["review", T`Review`]];
/** What each AI does when nobody writes anything else. */
const USUAL_NOTES = {
  script: T`Research the topic and write the script. Answer one question and explain the reason behind every fact.`,
  translation: T`Adapt it to the channel's other languages, without changing names or numbers. With only one language, this step is skipped.`,
  scenes: T`Draw and animate each scene, following the style.`,
  review: T`Look at the final video, give it a score from 0 to 100 and point out what is confusing, wrong or rushed.`,
};
const USUAL = { style: "", voices: {}, pace: "normal", pause: "normal", approve: ["script", "preview", "publishing"], ready: "wait", visibility: "" };
const PACE = { slow: T`Slow`, normal: T`Normal`, fast: T`Fast` }, PAUSE = { short: T`Short`, normal: T`Normal`, long: T`Long` };
const FLOW = {
  script: { name: T`Script`, icon: "M5 4h14v16H5zM9 9h6M9 13h6M9 17h3" },
  translation: { name: T`Translation`, icon: "M4 6h9M8.500 4v2c0 4-2 7-4.500 8.500M6 10c1 2.500 3 4 5.500 4.500M12 20l4.500-10L21 20M13.500 17h6" },
  voice: { name: T`Narration`, icon: "M12 4a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V7a3 3 0 0 0-3-3zM6 11.500a6 6 0 0 0 12 0M12 17.500V21" },
  approve: { name: T`Your approval`, icon: "M8 12.500l2.800 2.800L16.500 9.500M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" },
  review: { name: T`Review`, icon: "M12 4l2.400 5 5.600.700-4.100 3.800 1.100 5.500-5-2.800-5 2.800 1.100-5.500L4 9.700 9.600 9z" },
  ready: { name: T`When it is ready`, icon: "M4 7h16M4 12h10M4 17h7M17 13v7m0 0 3-3m-3 3-3-3" },
  scenes: { name: T`Scenes`, icon: "M4 5h16v14H4zM4 15l4.500-4.500 4 4 3-3L20 16M15.500 9h.010" },
  visibility: { name: T`Publishing`, icon: "M12 16V5m0 0L7.500 9.500M12 5l4.500 4.500M5 19h14" },
};
const STOPS = [["script", T`Script`, T`Before recording the voice and drawing`], ["preview", T`Preview`, T`Before the final quality video`], ["publishing", T`Final video`, T`Before it goes to the platforms`]];
const WATCH = [["", T`Same as the channel`, T`What each connected account says`], ["private", T`Private`, T`Only you`], ["unlisted", T`Unlisted`, T`Anyone with the link`], ["public", T`Public`, T`Everyone`], ["none", T`Don't publish`, T`You download the files`]];
const voiceName = (v) => /-(\w+?)(Multilingual)?Neural$/.exec(v)?.[1] ?? v;
let openStep = null;
/**
 * One row per step: who does it and what it does. "flow" is what counts now, "usual" what it goes back to.
 * "send" saves a change right away. In a video, "languages" are only its own.
 * "bare" shows only the choices of these steps, without who does them: a video has a place of its own for that. "gate preview" is the stop for approval at one point.
 */
function stepsCard({ title, hint, keys, flow, usual, send, languages, video = false, back, always = [], fixedStyle = false, bare = false, saved = true }) {
  const list = el(bare ? "div" : "ul", { className: bare ? "choices" : "flow" }), role = (k) => Object.hasOwn(USUAL_NOTES, k);
  const part = (k, f) => (role(k) ? { ais: { [k]: f.ais[k] }, notes: { [k]: f.notes[k] ?? "" }, ...(k === "scenes" ? { style: f.style } : {}) } : k === "voice" ? { voices: Object.fromEntries(languages.map((l) => [l, f.voices[l] ?? ""])), pace: f.pace, pause: f.pause } : { [k]: f[k] });
  const changed = (k) => JSON.stringify(part(k, flow)) !== JSON.stringify(part(k, usual));
  const voiceIn = (l) => flow.voices[l] ?? options.languages[l].voice;
  const what = (k) => {
    if (k === "scenes") return `${styleOf(flow.style)?.name ?? (video ? T`Same as the channel` : T`Style of each channel`)}. ${flow.notes.scenes ?? USUAL_NOTES.scenes}`;
    if (role(k)) return flow.notes[k] ?? USUAL_NOTES[k];
    if (k === "voice") return T`Pace: ${lower(PACE[flow.pace])}. Pauses: ${lower(PAUSE[flow.pause])}.`;
    if (k === "approve") { const on = STOPS.filter(([g]) => flow.approve.includes(g) || always.includes(g)); return on.length ? T`Stops at: ${listOf(on.map((x) => lower(x[1])))}` : T`Does everything without stopping`; }
    if (k === "ready") return flow.ready === "wait" ? T`You choose which ones to create` : T`It goes to the end of the line`;
    return WATCH.find(([x]) => x === flow.visibility)[2];
  };
  const who = (k) => (role(k) ? aiChip(providerOf(flow.ais[k]) ?? flow.names?.[k] ?? "?") : el("span", { className: "who plain" }, k === "voice" ? listOf([...new Set(languages.map((l) => voiceName(voiceIn(l))))].slice(0, 2)) : k === "approve" ? T`${STOPS.filter(([g]) => flow.approve.includes(g) || always.includes(g)).length} of 3` : k === "ready" ? flow.ready === "wait" ? T`Wait for me` : T`Create by itself` : WATCH.find(([x]) => x === flow.visibility)[1]));
  const merge = (x) => { for (const [k, v] of Object.entries(x)) if (["ais", "notes", "voices"].includes(k)) for (const [n, y] of Object.entries(v)) { if (y) flow[k][n] = y; else delete flow[k][n]; } else flow[k] = v; };
  /** Shows the change at once. If it can't be saved, says why and puts the old one back. */
  const change = async (x, redraw = true) => {
    const was = structuredClone(flow); merge(x); if (redraw) draw(); else refresh();
    try { await send(x); } catch (e) { flow = was; draw(); notify(e.message); }
  };
  const refresh = () => { if (bare) return void list.querySelector(".under")?.replaceWith(under()); const k = openStep, row = list.querySelector(`[data-step="${k}"]`); if (!row) return; row.querySelector(".what").textContent = what(k); const u = list.querySelector(".under"); u.firstChild.textContent = stateText(k); u.lastChild.hidden = !changed(k); };
  const stateText = (k) => (video ? changed(k) ? T`Only for this video. Saved.` : T`Same as the other videos.` : changed(k) ? T`Saved. Counts for the next videos.` : T`This is the default.`);
  const gate = ([g, name, text]) => el("label", { className: "switch" }, el("span", {}, name, el("small", {}, always.includes(g) ? T`The channel's group always requires it` : text)), el("input", { type: "checkbox", role: "switch", "data-key": `gate ${g}`, checked: flow.approve.includes(g) || always.includes(g), disabled: always.includes(g), onchange: (e) => change({ approve: STOPS.map((x) => x[0]).filter((x) => (x === g ? e.target.checked : flow.approve.includes(x))) }) }));
  function nodesFor(k) {
    const nodes = [];
    if (k.startsWith("gate ")) { const [g, , text] = STOPS.find(([x]) => k === `gate ${x}`); nodes.push(gate([g, T`Stop here for me to approve`, text])); }
    if (role(k) && !bare) nodes.push(aiCards(T`Who does it`, flow.ais[k], (id) => change({ ais: { [k]: id } }), { role: k, hint: (a) => [aiHint(a), a.isDefault && T`default`].filter(Boolean).join(" · "), here: async (id) => { openStep = k; await back({ ais: { [k]: id } }); } }), modelCards(flow.ais[k], (id) => change({ ais: { [k]: id } })));
    if (k === "scenes" && !fixedStyle) {
      const styles = options.styles.filter((s) => !s.archived || s.id === flow.style), first = video ? !usual.style && { value: "", name: T`Same as the channel` } : { value: "", name: T`Style of each channel`, hint: T`Set in Channels` };
      nodes.push(cards(T`Style`, [...(first ? [first] : []), ...styles.map((s) => ({ value: s.id, name: styleName(s), picture: pictureOf(s) }))], flow.style, (style) => change({ style }), { pictures: true }));
    }
    if (k === "voice") {
      for (const l of languages) nodes.push(cards(languages.length > 1 ? T`Who narrates in ${languageName(l)}` : T`Who narrates`, Object.entries(options.languages[l].voices).map(([v, g]) => ({ value: v, name: voiceName(v), hint: g === "male" ? T`Male voice` : T`Female voice` })), voiceIn(l), (v) => change({ voices: { [l]: v === options.languages[l].voice ? "" : v } })));
      nodes.push(el("div", { className: "twin" }, cards(T`Pace`, Object.entries(PACE).map(([value, name]) => ({ value, name })), flow.pace, (pace) => change({ pace })), cards(T`Pause between scenes`, Object.entries(PAUSE).map(([value, name]) => ({ value, name })), flow.pause, (pause) => change({ pause }))));
    }
    if (k === "approve") nodes.push(cards(T`How much you want to check`, [{ value: "script,preview,publishing", name: T`Everything`, hint: T`Script, preview and final video` }, { value: "preview", name: T`Only the preview`, hint: T`The rest goes on by itself if the score is good` }, { value: "", name: T`Nothing`, hint: T`It only stops if the score is low` }], flow.approve.join(), (v) => change({ approve: v ? v.split(",") : [] })), el("div", {}, STOPS.map(gate)));
    if (k === "ready") nodes.push(cards(T`What happens after the narration`, [{ value: "wait", name: T`Wait for me`, hint: T`You choose which ones to create` }, { value: "create", name: T`Create by itself`, hint: T`It goes to the end of the line` }], flow.ready, (ready) => change({ ready })), !video && el("p", { className: "hint" }, T`For the topics you add here. A video made in New video goes on by itself.`));
    if (k === "visibility") nodes.push(cards(T`Who can watch on YouTube`, WATCH.map(([value, name, h]) => ({ value, name, hint: h })), flow.visibility, (visibility) => change({ visibility })), el("p", { className: "hint" }, T`Only for channels with a connected account. The others give you the files.`));
    if (role(k)) {
      let wait; const text = el("textarea", { rows: 3, maxLength: 4000, value: flow.notes[k] ?? USUAL_NOTES[k] });
      const save = () => { clearTimeout(wait); wait = null; const t = text.value.trim(), note = t === USUAL_NOTES[k] ? "" : t; if (note !== (flow.notes[k] ?? "")) change({ notes: { [k]: note } }, false); };
      text.addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(save, 700); }); text.addEventListener("change", save);
      nodes.push(field(T`What it does`, text));
    }
    return nodes;
  }
  /** Whether these choices are only of this video, and the way back. */
  function under() {
    const own = keys.filter((k) => !k.startsWith("gate ") && changed(k)), gates = keys.filter((k) => k.startsWith("gate ")).map((k) => k.slice(5)), other = own.length || gates.some((g) => flow.approve.includes(g) !== usual.approve.includes(g));
    const reset = el("button", { type: "button", className: "quiet", hidden: !own.length, onclick: () => change(Object.assign({}, ...own.map((k) => part(k, usual)))) }, T`Use the general choice`);
    return el("div", { className: "under" }, el("span", { className: "hint", role: "status" }, other ? T`Only for this video. Saved.` : T`Same as the other videos.`), reset);
  }
  function panel(k) {
    const reset = el("button", { type: "button", className: "quiet", hidden: !changed(k), onclick: async () => { const was = part(k, flow); await change(part(k, usual)); notify(video ? T`${FLOW[k].name}: same as the other videos.` : T`${FLOW[k].name}: back to the default.`, () => change(was)); } }, video ? T`Use the general choice` : T`Back to the default`);
    return el("div", { className: "panel", id: `step-${k}` }, nodesFor(k), el("div", { className: "under" }, el("span", { className: "hint", role: "status" }, stateText(k)), reset));
  }
  function draw() {
    const f = document.activeElement, inside = list.contains(f), value = inside && f.type === "radio" ? f.value : null, legend = value !== null && f.closest("fieldset").querySelector("legend").textContent, key = inside && f.dataset.key, step = inside && f.dataset.step;
    list.replaceChildren(...(bare ? [...keys.flatMap(nodesFor), saved && under()].filter(Boolean) : keys.map((k) => el("li", {}, el("button", { type: "button", className: "head", "data-step": k, ariaExpanded: String(openStep === k), onclick: () => { openStep = openStep === k ? null : k; draw(); if (openStep) list.querySelector(".panel")?.scrollIntoView({ block: "nearest" }); } },
      el("span", { className: "ic" }, drawIcon(FLOW[k].icon)), el("span", {}, el("b", {}, FLOW[k].name), el("span", { className: "what" }, what(k))), who(k), iconOf("down")), openStep === k && panel(k)))));
    if (step) list.querySelector(`[data-step="${step}"]`)?.focus();
    else if (key) list.querySelector(`[data-key="${key}"]`)?.focus();
    else if (value !== null) for (const s of list.querySelectorAll("fieldset")) if (s.querySelector("legend").textContent === legend) s.querySelector(`input[value="${CSS.escape(value)}"]`)?.focus();
  }
  draw();
  if (bare) return list;
  return el("section", { className: "card" }, el("div", { className: "row part-row" }, el("div", {}, el("h2", {}, title), el("p", { className: "hint" }, hint))), list);
}
/** The choices that count for every new video. */
const generalSteps = (keys, sent = () => {}, more = {}) => {
  const { chosen: _, ...now } = options.flow, flow = structuredClone(now), d = options.ais.find((a) => a.isDefault).id, languages = [...new Set(activeOnes().flatMap((g) => g.channels.flatMap((c) => c.languages)))].filter((l) => options.languages[l]);
  // The default is saved as "no choice", so it follows when the person changes the default AI.
  const send = async (x) => { options.flow = await api("flow", x.ais ? { ...x, ais: Object.fromEntries(Object.entries(x.ais).map(([k, v]) => [k, v === d ? "" : v])) } : x); if (x.ais) sent(); };
  return stepsCard({ title: T`Who does what`, hint: T`It comes ready. Tap a step to change it.`, keys, flow, usual: { ...structuredClone(USUAL), ais: Object.fromEntries(ROLES.map(([r]) => [r, d])), notes: {} }, languages: languages.length ? languages : ["en-US"], send, back: send, ...more });
};

// ---------- The person's own tests ----------
const LAB = "factory-tests", labSaved = (() => { try { return JSON.parse(localStorage.getItem(LAB)) ?? {}; } catch { return {}; } })();
/** What was typed and marked in each test. "on" has the marked ones, and starts without any that charges. */
const labs = { text: { request: "", duration: 15, search: false, ...labSaved.text, on: null }, media: { request: "", format: "9:16", ...labSaved.media, on: null } };
const PRICE = { free: T`Free`, plan: T`In your plan`, paid: T`Paid`, none: T`No cost` }, price = (kind) => el("span", { className: `price is-${kind}` }, PRICE[kind]);
const keyOf = (e) => `${e.type} ${e.provider}`, SEARCH_USD = .02, MOST = 12;
const LAB_GROUPS = {
  text: [["text", "free", T`Free`, 6], ["text", "plan", T`In your plan`, 9], ["text", "paid", T`Paid`, 0]],
  media: [["scene", "free", T`Animated scene, free`, 3], ["scene", "plan", T`Animated scene, in your plan`, 9], ["image", "paid", T`Picture, paid`, 0], ["video", "paid", T`5-second video, paid`, 0], ["scene", "paid", T`Animated scene, paid`, 0]],
};
/** Puts an AI in a step of the next videos. One that charges goes through the form first, where the person sets how much it may spend. */
async function useIn(role, e, then) {
  const { from, model } = splitAi(e.provider), own = options.ais.find((a) => a.provider === e.provider), base = from !== "openrouter" && options.ais.find((a) => a.provider === from), was = options.flow.chosen[role] ? options.flow.ais[role] : "";
  const put = async (id) => { await api("flow", { ais: { [role]: id } }); await reload(); };
  if ((own && unableTo(own, role)) || (!own && from === "openrouter" && (e.group === "paid" || role === "script"))) { comeBack = { hash: location.hash, use: put, ...(own ? { edit: own.id } : { model }) }; location.hash = "ais/list"; return; }
  const id = own ? own.id : base ? `${base.id}:${model}` : (await api("ais", { name: e.name.slice(0, 40), provider: e.provider, limit_usd: 0, sees: e.sees ?? null })).id;
  await put(id); then(); notify(T`${e.name} now does this step in the next videos.`, () => put(was).then(then).catch((x) => notify(x.message)));
}
async function labPart(slot, kind, here) {
  const v0 = visit, S = labs[kind], text = kind === "text"; slot.replaceChildren(el("p", { className: "hint", role: "status" }, T`Loading the list of AIs…`));
  let { catalog: { [kind]: all }, [kind]: last } = await api("lab"); if (v0 !== visit || !here()) return;
  const store = () => { try { localStorage.setItem(LAB, JSON.stringify(Object.fromEntries(Object.entries(labs).map(([k, { on: _, ...x }]) => [k, x])))); } catch { /* no space: carry on without it */ } };
  const mainLanguage = activeOnes().flatMap((g) => g.channels)[0]?.languages[0], language = options.languages[mainLanguage] ? mainLanguage : TEST_LANGUAGE;
  const canUse = (e) => (e.problem ? T`Needs setup` : e.formats && !e.formats.includes(S.format) ? T`Only landscape` : null), costOf = (e) => e.usd + (text && S.search && e.group !== "plan" ? SEARCH_USD : 0);
  if (!S.on) { const first = (g, n) => all.filter((e) => e.group === g && e.type !== "image" && e.type !== "video" && !e.problem).slice(0, n); S.on = new Set([...first("free", text ? 3 : 2), ...first("plan", 1)].map(keyOf)); }
  const picked = () => all.filter((e) => S.on.has(keyOf(e)) && !canUse(e)), isBusy = () => Boolean(last?.results.some((r) => r.state === "working"));
  const error = el("p", { className: "error", role: "alert" }), total = el("strong"), detail = el("p", { className: "hint" }), said = el("p", { className: "sr-only", role: "status" }), outcome = el("section", { className: "card" }), lists = el("div", { className: "stack" });
  const request = el("textarea", { rows: 3, maxLength: 2000, value: S.request, placeholder: text ? T`A curious script about why cats land on their feet. Start with a question and explain the reason.` : T`An orange cat falling from a window and turning in the air until it lands on its feet.`, oninput: () => { S.request = request.value; error.textContent = ""; store(); } });
  const about = (usd) => (usd < .01 ? T`less than ${dollars(.01)}` : T`about ${dollars(usd)}`);
  const send = async (items) => { ({ [kind]: last } = await api("lab", { kind, request: S.request, language, ...(text ? { duration: S.duration, search: S.search } : { format: S.format }), items: items.map(({ type, provider }) => ({ type, provider })), expected: items.reduce((n, e) => n + costOf(e), 0) })); show(); summary(); watch(); };
  const go = el("button", { type: "button", className: "primary", onclick: () => busy(go, error, async () => {
    if (request.value.trim().length < 3) refuse(request, T`Write what you want.`);
    await send(picked()); outcome.scrollIntoView({ block: "nearest" });
  }).finally(summary) });
  function watch() { if (isBusy()) repeatLater(3000, async () => {
    const before = JSON.stringify(last);
    try { ({ [kind]: last } = await api("lab/results")); } catch { return watch(); }
    if (v0 !== visit || !here()) return;
    if (JSON.stringify(last) !== before) { show(); summary(); if (!isBusy()) said.textContent = T`The test is done.`; }
    watch();
  }); }
  function summary() {
    const l = picked(), usd = l.reduce((n, e) => n + costOf(e), 0), n = (g) => l.filter((e) => e.group === g).length;
    total.textContent = !l.length ? T`Choose at least one AI` : l.length > MOST ? T`Choose up to ${MOST} AIs at a time` : `${l.length === 1 ? T`1 AI` : T`${l.length} AIs`} · ${usd ? about(usd) : T`no charge`}`;
    detail.textContent = [n("free") && T`Free: ${n("free")}`, n("plan") && T`In your plan: ${n("plan")}`, n("paid") && T`Paid: ${n("paid")}`, usd > 0 && T`Charged by OpenRouter.`].filter(Boolean).join(" · ");
    go.textContent = isBusy() ? T`Working…` : text ? T`Generate texts` : T`Generate scenes`; go.disabled = !l.length || l.length > MOST || isBusy();
  }
  // Which groups are open, and what was typed to find one of a long list.
  const open = new Set(), find = {};
  function group([type, g, title, count]) {
    const l = all.filter((e) => e.type === type && e.group === g); if (!l.length) return null;
    const id = `${type} ${g}`, isOpen = open.has(id), box = el("div", { className: "opts" }), count2 = el("p", { className: "hint", role: "status" });
    const option = (e) => { const off = canUse(e); return el("label", { className: "opt" }, el("input", { type: "checkbox", value: keyOf(e), checked: S.on.has(keyOf(e)) && !off, disabled: Boolean(off), onchange: (x) => { if (x.target.checked) S.on.add(keyOf(e)); else S.on.delete(keyOf(e)); summary(); if (all2) all2.textContent = markText(); } }),
      face(e.provider, e.name), el("span", {}, el("b", {}, e.name), el("small", {}, off ?? (costOf(e) ? about(costOf(e)) : PRICE[g]))), el("i", { className: "mark" }, iconOf("check"))); };
    const some = l.filter((e, i) => (count ? i < count : e.top) || S.on.has(keyOf(e))), rest = l.length - some.length;
    const fillBox = () => {
      const words = plain(find[id] ?? "").split(/\s+/).filter(Boolean), found = isOpen ? l.filter((e) => words.every((w) => plain(`${e.name} ${e.provider}`).includes(w))) : some, shown = found.slice(0, 30);
      box.replaceChildren(...shown.map(option), ...(!isOpen && rest ? [el("button", { type: "button", className: "opt add", "data-key": `more ${id}`, onclick: () => { open.add(id); fields(); (lists.querySelector(`[data-find="${id}"]`) ?? lists.querySelectorAll(`[data-group="${id}"] input`)[some.length])?.focus(); } }, T`Show ${rest} more`)] : []));
      count2.textContent = !isOpen || found.length <= 30 ? found.length ? "" : T`No AI with this name.` : T`Showing 30 of ${found.length}. Type a name to find the others.`;
    };
    const usable = l.filter((e) => !canUse(e)), allOn = () => usable.every((e) => S.on.has(keyOf(e))), markText = () => (allOn() ? T`Unmark all of these` : T`Mark all of these`);
    const all2 = g === "free" && el("button", { type: "button", className: "link", "data-key": `all ${id}`, onclick: () => { const on = !allOn(); usable.forEach((e) => (on ? S.on.add(keyOf(e)) : S.on.delete(keyOf(e)))); open.add(id); fields(); lists.querySelector(`[data-key="all ${id}"]`).focus(); } }, markText());
    fillBox();
    return el("fieldset", { className: "takers", "data-group": id }, el("legend", {}, title), all2, isOpen && l.length > 30 && el("input", { type: "search", ariaLabel: T`Find an AI`, placeholder: T`Find an AI`, "data-find": id, value: find[id] ?? "", oninput: (e) => { find[id] = e.target.value; fillBox(); } }), box, count2);
  }
  const fields = () => { lists.replaceChildren(...LAB_GROUPS[kind].map(group).filter(Boolean)); summary(); };
  function card(r) {
    const e = all.find((x) => keyOf(x) === keyOf(r)) ?? r, who = el("div", {}, el("span", { className: "who" }, face(r.provider, r.name), el("span", {}, r.name))), wrong = el("p", { className: "error", role: "alert" }), tall = last.format === "9:16" ? " tall" : "", kindName = { scene: T`Animated scene`, image: T`Still picture`, video: T`Video` }[r.type];
    if (r.state === "working") return el("li", { className: "tested" }, who, el("div", { className: "made-by wait" }, el("span", { className: "spin", ariaHidden: "true" }), T`Working…`));
    if (r.state === "error") {
      const again = el("button", { type: "button", disabled: isBusy() || !all.includes(e) || Boolean(canUse(e)), onclick: () => busy(again, wrong, async () => { S.request = request.value = last.request; if (text) Object.assign(S, { duration: last.duration, search: last.search }); else S.format = last.format; top(); fields(); store(); await send([e]); }) }, e.group === "paid" ? T`Try again, ${about(costOf(e))}` : T`Try again`);
      return el("li", { className: "tested" }, who, el("div", { className: "made-by wait" }, known(r.detail)), wrong, again);
    }
    const src = `/api/lab/${r.file}/file`, role = text ? "script" : "scenes", inUse = r.type !== "image" && r.type !== "video" && providerOf(options.flow.ais[role]) === r.provider;
    const made = text ? el("div", { className: "made-by lines", tabIndex: 0, role: "region", ariaLabel: T`Text by ${r.name}` }, el("p", { className: "name" }, r.script.title), r.script.scenes.map((c) => el("p", {}, c.line)))
      : r.type === "image" ? el("a", { href: src, target: "_blank", rel: "noreferrer", ariaLabel: T`See the picture by ${r.name} in full size` }, el("img", { className: `made-by${tall}`, src, alt: T`Picture by ${r.name}` }))
        : el("video", { className: `made-by${tall}`, src, controls: true, loop: true, playsInline: true, preload: "metadata", ariaLabel: T`Video by ${r.name}`, ...(r.type === "scene" ? { poster: src.replace(".mp4", ".jpg") } : {}) });
    const use = el("button", { type: "button", disabled: inUse, onclick: () => busy(use, wrong, async () => {
      if (r.type === "image" || r.type === "video") { const d = saved(); try { localStorage.setItem(DRAFT, JSON.stringify({ ...d, scenes: r.type, media: { ...d.media, [r.type]: r.provider } })); } catch { /* no space */ } location.hash = "new"; return; }
      await useIn(role, e, () => { if (v0 === visit && here()) show(); });
    }) }, inUse ? T`In use` : text ? T`Use for the scripts` : r.type === "scene" ? T`Use for the scenes` : T`Use in a new video`);
    return el("li", { className: `tested${inUse ? " on" : ""}` }, who, made,
      el("dl", {}, text ? fact(T`Length`, T`${r.spoken} s of speech`) : fact(T`Kind`, kindName), r.problems && fact(T`Check`, r.problems.length ? r.problems.map((x) => FLAWS[x]).join(", ") : T`Passed`, r.problems.length ? "no" : "ok"), fact(T`Time`, tookText(r.seconds)), fact(T`Cost`, paidText(r))),
      el("div", {}, use, text && el("button", { type: "button", className: "link", onclick: () => { ready = { name: "test.json", script: r.script }; location.hash = "queue"; } }, T`Create a video with this text`), wrong));
  }
  function show() {
    outcome.hidden = !last?.results.length; if (outcome.hidden) return;
    outcome.replaceChildren(el("div", { className: "part" }, el("h2", {}, T`Result`), el("p", { className: "hint asked" }, last.request)), el("ul", { className: "tests" }, last.results.map(card)));
  }
  const slots = el("div", { className: "twin" });
  const top = () => slots.replaceChildren(...(text ? [
    cards(T`Length of the narration`, [15, 30, 60].map((n) => ({ value: n, name: `${n} s` })), S.duration, (n) => { S.duration = n; store(); }),
    el("label", { className: "switch" }, el("span", {}, T`Search the internet`, el("small", {}, T`Checks the facts. OpenRouter charges for it, even in the free ones.`)), el("input", { type: "checkbox", role: "switch", checked: S.search, onchange: (e) => { S.search = e.target.checked; store(); fields(); } })),
  ] : [cards(T`Format`, [{ value: "9:16", name: T`Portrait` }, { value: "16:9", name: T`Landscape` }], S.format, (x) => { S.format = x; store(); fields(); })]));
  const lacking = options.providers.text.find((x) => x.name === "openrouter").missing;
  slot.replaceChildren(el("section", { className: "card" }, el("div", { className: "bench" }, field(text ? T`What text do you want?` : T`What should show up?`, request, text ? T`Write it your way: subject, tone, audience, how to start.` : T`They all get the same request. The free ones draw and animate with code. Ready pictures and videos are charged.`), slots, lacking && el("p", { className: "hint" }, T`The free and paid ones need the OpenRouter key.`, " ", known(lacking)), lists), el("div", { className: "footer" }, el("div", {}, total, detail, error), go)), outcome, said);
  top(); fields(); show(); watch();
}

// ---------- The AIs of each job ----------
const BEST_FOR = { script: T`Best free for text`, translation: T`Best free for text`, scenes: T`Best free for drawing`, review: T`Best free that sees` };
const priceOf = (a) => (a.paid ? "paid" : splitAi(a.provider).from === "openrouter" ? "free" : "plan");
let openJob = null;
/** Each job with only the AIs that can do it, and what they charge. */
function jobsScreen() {
  const v0 = visit, slot = el("div", { className: "stack" }); let best = null;
  const JOBS = [[T`Text`, T`AIs that write. They make no pictures.`, [["script", FLOW.script, T`Researches the topic and writes the story`], ["translation", FLOW.translation, T`Takes the script to the other languages`]]],
    [T`Video`, T`What people see and hear.`, [["scenes", { ...FLOW.scenes, name: T`Drawing of the scenes` }, T`Draws and animates each scene`], ["review", FLOW.review, T`Watches the video and gives it a score`], ["voice", FLOW.voice, T`Reads the script aloud`], ["media", { name: T`Pictures and videos made by AI`, icon: STATIONS.preview.icon }, T`Optional. OpenRouter charges for them`]]]];
  const mode = () => { const s = saved().scenes; return s === "image" || s === "video" ? s : "code"; }, nameIn = (a, role) => (a.provider === BEST_FREE ? BEST_FOR[role] : aiName(a));
  const doer = (role) => aiById(options.flow.ais[role]);
  const who = (k) => {
    const [name, kind] = k === "voice" ? ["Edge", "free"] : k === "media" ? [{ code: T`Off`, image: T`AI images`, video: T`AI video` }[mode()], mode() === "code" ? "none" : "paid"] : [doer(k).provider === BEST_FREE ? BEST_FOR[k] : faceOf(providerOf(options.flow.ais[k])).name, priceOf(doer(k))];
    return el("span", { className: "does" }, el("span", {}, name), price(kind));
  };
  const change = async (role, id) => { const d = options.ais.find((a) => a.isDefault).id; try { options.flow = await api("flow", { ais: { [role]: id === d ? "" : id } }); } catch (e) { notify(e.message); } if (v0 === visit) draw(true); };
  function free(role) {
    const l = best?.[role] ?? []; if (!l.length) return null;
    const wrong = el("p", { className: "error", role: "alert" });
    return el("details", { className: "free-ones", open: openFree, ontoggle: (e) => { openFree = e.target.open; } }, el("summary", {}, T`See the free models for this job (${l.length})`), role === "script" && el("p", { className: "hint" }, T`The models are free, but the web search a script needs is charged. The form asks for a limit.`), el("ul", {}, l.map((m) => {
      const e = { ...m, provider: `openrouter/${m.id}`, group: "free" }, on = providerOf(options.flow.ais[role]) === e.provider, use = el("button", { type: "button", className: "quiet", disabled: on, ariaLabel: on ? null : `${T`Use`}: ${m.name}`, onclick: () => busy(use, wrong, () => useIn(role, e, () => { if (v0 === visit) draw(); })) }, on ? T`In use` : T`Use`);
      return el("li", {}, el("span", {}, m.name, el("small", {}, [m.drawing && T`drawing ${number(m.drawing)}`, m.intelligence !== null && T`intelligence ${number(m.intelligence)}`].filter(Boolean).join(", ") || T`no score`)), use);
    })), wrong);
  }
  let openFree = false;
  function panel(k) {
    const test = (job) => el("a", { href: "#ais/test", onclick: () => { bench.job = job; } }, T`Compare them in the test`);
    if (k === "voice") return [generalSteps(["voice"], undefined, { bare: true, saved: false }), el("p", { className: "hint" }, T`Edge is free. The paid voices of OpenRouter are in New video, for one video at a time.`)];
    if (k === "media") {
      const missing = options.providers.image.find((p) => p.name === "openrouter").missing && T`Needs setup`;
      return [cards(T`Pictures and videos made by AI`, [{ value: "code", name: T`Off`, hint: T`The scenes are drawn with code`, price: price("none") }, { value: "image", name: T`AI images`, hint: "OpenRouter", off: missing, price: price("paid") }, { value: "video", name: T`AI video`, hint: "OpenRouter", off: missing, price: price("paid") }], mode(), (scenes) => { try { localStorage.setItem(DRAFT, JSON.stringify({ ...saved(), scenes })); } catch { /* no space */ } draw(true); }), el("p", { className: "hint" }, T`Counts for New video, where you choose the model and the spending limit.`), test("media")];
    }
    const now = doer(k), today = best?.[k]?.[0]?.name;
    return [cards(T`Who does it`, aisFor(k, now.id).map((a) => ({ value: a.id, name: nameIn(a, k), hint: a.provider === BEST_FREE && today ? T`Today: ${today}` : a.paid || splitAi(a.provider).model && a.provider !== BEST_FREE && priceOf(a) === "plan" ? aiHint(a) : a.isDefault ? T`default` : null, off: unableTo(a, k), face: face(a.provider), price: price(priceOf(a)) })), now.id, (id) => change(k, id)), modelCards(options.flow.ais[k], (id) => change(k, id)), free(k), test(k === "script" ? "text" : k === "scenes" ? "media" : k)];
  }
  function draw(keep = false) {
    const at = keep && document.activeElement?.value;
    slot.replaceChildren(...JOBS.map(([title, hint, l]) => el("section", { className: "card" }, el("div", { className: "part" }, el("h2", {}, title), el("p", { className: "hint" }, hint)), el("ul", { className: "flow" }, l.map(([k, { name, icon }, what]) => el("li", {},
      el("button", { type: "button", className: "head", "data-job": k, ariaExpanded: String(openJob === k), onclick: () => { openJob = openJob === k ? null : k; draw(); slot.querySelector(`[data-job="${k}"]`).focus(); } }, el("span", { className: "ic" }, drawIcon(icon)), el("span", {}, el("b", {}, name), el("span", { className: "what" }, what)), who(k), iconOf("down")),
      openJob === k && el("div", { className: "panel" }, panel(k))))))));
    if (at) slot.querySelector(`.panel input[value="${CSS.escape(at)}"]`)?.focus();
  }
  const about = [["free", T`charges nothing`], ["plan", T`uses the limit of your Claude or ChatGPT plan`], ["paid", T`charges each use`]];
  screen.replaceChildren(el("div", {}, el("h1", {}, T`AIs`), el("p", { className: "hint" }, T`Each job shows only the AIs that can do it.`)), aiParts("ais"), el("div", { className: "prices" }, about.map(([k, x]) => el("span", {}, price(k), x))), slot);
  draw();
  api("free-models").then((x) => { best = x.best; if (v0 === visit) draw(true); }, () => {});
}

// ---------- The script, by hand ----------
/** What was typed and not saved yet, by video. It survives going to another screen. */
const drafts = new Map();
const SCREEN_NAMES = { t1: T`On the board`, t2: T`Then`, title: T`Title`, country: T`Country`, countryNote: T`Note`, place: T`Place`, note: T`Note`, river1: T`River`, river2: T`River`, city1: T`City`, city2: T`City`, city3: T`City`, name: T`Name`, date: T`Date`, tag: T`Label`, keys: T`Big words`, number: T`Number`, unit: T`Unit`, from: T`From`, to: T`To` };
const seconds = (text) => text.trim().split(/\s+/).filter(Boolean).length / 2.4;
const isDirty = (d) => JSON.stringify(d.script) !== d.was;
const anyDirty = () => [...drafts.values()].some(isDirty);
function draftOf(id, script) {
  const was = JSON.stringify(script), d = drafts.get(id);
  if (d?.was === was) return d;
  const fresh = { script: JSON.parse(was), was, authors: { scenes: {} }, reasons: [], form: null }; drafts.set(id, fresh); return fresh;
}
/** Another version, by another AI: being made, stopped, or side by side with the current one. "drop" forgets it. */
function versionsBox(o, { old, show, drop, closed, retry, use, waiting, drawn = false }) {
  const problem = el("p", { className: "error", role: "alert" }), act = (text, cssClass, fn) => { const b = el("button", { type: "button", className: cssClass, onclick: () => busy(b, problem, fn) }, text); return b; };
  const close = act(T`Cancel`, "", async () => { await drop(); closed(); });
  if (o.state === "working") return el("div", { className: "try", role: "status" }, el("div", { className: "wait" }, el("span", { className: "spin", ariaHidden: "true" }), el("span", {}, el("strong", {}, T`${o.name} is making another version`), el("br"), el("span", { className: "hint" }, waiting))), problem, el("div", { className: "foot" }, close));
  if (o.state === "error") return el("div", { className: "try" }, el("p", { className: "error", role: "alert" }, known(o.detail)), problem, el("div", { className: "foot" }, close, act(T`Try again`, "primary", async () => { await drop(); retry(o.reason); })));
  const side = (provider, title, fresh, button) => el("section", { className: `ver${fresh ? " new" : ""}` }, el("header", {}, aiChip(provider), el("span", { className: "hint" }, title)), el("div", { className: "shown" }, show(fresh)), button);
  return el("div", { className: "try" }, el("h3", { tabIndex: -1 }, T`Which one is better?`), el("div", { className: `duo${drawn ? " drawn" : ""}` }, side(old, T`Current`, false, act(T`Keep the current one`, "", async () => { await drop(); closed(); })), side(o.ai, T`New`, true, act(T`Use the new one`, "primary", use))), problem, el("div", { className: "foot" }, act(T`Try another AI again`, "link", async () => { await drop(); retry(""); })));
}
/** The script as a page to write on, with other versions by other AIs. "again" reads the video once more; "head" says who wrote it. */
function scriptEditor(v, script, { did, again, approve, after, watch, head }) {
  const d = draftOf(v.id, script), route = `videos/${encodeURIComponent(v.id)}`, hand = Boolean(styleOf(v.request.style)?.handwritten), locked = v.active, drawn = did("scenes");
  const box = el("div", { className: "editor" }), info = el("p", { role: "status" }), error = el("p", { className: "error", role: "alert" });
  const undoTo = () => { const was = structuredClone(d); return () => { Object.assign(d, was); draw(); }; };
  const authorOf = (scene) => (scene ? d.authors.scenes[scene] ?? (d.authors.script ? d.authors.script : v.authors.scenes[scene]) : null) ?? d.authors.script ?? v.authors.script ?? v.request.providers.script;
  const grow = (attributes) => el("textarea", { rows: 1, readOnly: locked, ...attributes });
  const discard = el("button", { type: "button", className: "quiet", onclick: () => { const back = undoTo(); drafts.delete(v.id); Object.assign(d, draftOf(v.id, script)); drafts.set(v.id, d); draw(); notify(T`Changes discarded.`, back); } }, T`Discard`);
  const save = async () => {
    const r = await api(`${route}/script`, { script: d.script, authors: d.authors, reasons: d.reasons }); drafts.delete(v.id); return r;
  };
  const go = el("button", { type: "button", className: "primary", onclick: () => busy(go, error, async () => {
    if (approve) { if (isDirty(d)) await save(); await approve(); return; }
    const r = await save(); await again(); notify(r.again ? T`Saved. Only what changed is being made again.` : T`Saved.`);
  }) });

  function bottom() {
    const old = JSON.parse(d.was).scenes, now = d.script.scenes, dirty = isDirty(d), sameScene = (c) => JSON.stringify(old.find((x) => x.id === c.id)) === JSON.stringify(c);
    const voice = old.length !== now.length || now.some((c, i) => old[i]?.id !== c.id || old.find((x) => x.id === c.id)?.line !== c.line), images = now.filter((c) => !sameScene(c)).length, t = Math.round(now.reduce((n, c) => n + seconds(c.line), 0));
    const redo = [voice && T`the narration`, drawn && images && (images === 1 ? T`1 drawing` : T`${images} drawings`)].filter(Boolean);
    info.replaceChildren(el("strong", {}, `${now.length === 1 ? T`1 scene` : T`${now.length} scenes`} · ${t < 60 ? `${t} s` : `${Math.floor(t / 60)} min ${t % 60} s`}`), el("br"), el("span", { className: "hint" }, locked ? T`You can edit when the current step finishes.` : approve ? after : !dirty ? T`Everything is saved.` : redo.length ? T`Redoes ${listOf(redo)}. The rest stays as it is.` : T`Only the texts change. The video stays as it is.`));
    discard.hidden = !dirty; go.hidden = !approve && !dirty; go.disabled = locked; go.textContent = approve ? T`Approve script` : did("voice") || v.status === "error" ? T`Save and redo` : T`Save`;
  }

  // ----- Another version -----
  /** What is being tried on another station doesn't show up here. */
  const other = () => (["script", "line"].includes(v.other?.what) ? v.other : null);
  const target = (scene) => (other() ? (other().scene ?? null) === scene : d.form?.scene === scene);
  const drop = async () => { await api(`${route}/drop-try`, {}); v.other = null; };
  const openForm = (scene, more = {}) => {
    const now = authorOf(scene), others = options.ais.filter((a) => !unableTo(a, "script"));
    d.form = { scene, ai: (others.find((a) => a.provider !== now) ?? others[0] ?? options.ais[0]).id, reason: "", ...more }; draw();
    const t = box.querySelector(".try"); t.scrollIntoView({ block: "nearest" }); t.querySelector("input:checked, button")?.focus({ preventScroll: true });
  };
  const tryButton = (scene, cssClass = "link") => (locked || target(scene) ? null : el("button", { type: "button", className: cssClass, "data-key": `try ${scene ?? ""}`, disabled: Boolean(v.other), onclick: () => openForm(scene) }, T`Try another AI`));
  function tryBox(scene) {
    const o = other(), closed = () => { d.form = null; draw(); box.querySelector(`[data-key="try ${scene ?? ""}"]`)?.focus(); };
    if (o) return versionsBox(o, {
      old: authorOf(scene), drop, closed, waiting: T`The current one stays, and you can leave this page.`, retry: (reason) => openForm(scene, { reason }),
      show: (fresh) => { const s = (fresh ? o.script : d.script).scenes; return o.what === "line" ? el("p", {}, s.find((c) => c.id === scene)?.line ?? "") : el("ol", {}, s.map((c) => el("li", {}, c.line))); },
      use: async () => {
        const back = undoTo(); await drop();
        if (o.what === "script") { d.script = o.script; d.authors = { script: o.ai, scenes: {} }; }
        else { const c = d.script.scenes.find((x) => x.id === scene), n = o.script.scenes.find((x) => x.id === scene); if (c) Object.assign(c, { line: n.line, screen: n.screen }); d.authors.scenes[scene] = o.ai; }
        if (o.reason) d.reasons.push({ scene, text: o.reason });
        d.form = null; draw(); notify(T`The version by ${o.name} was chosen. Save to keep it.`, back);
      },
    });
    const f = d.form, problem = el("p", { className: "error", role: "alert" }), now = authorOf(scene), focus = (s) => { draw(); box.querySelector(`.try ${s}`)?.focus(); };
    const reason = el("textarea", { rows: 2, maxLength: 4000, value: f.reason, placeholder: T`It is rushed and hard to follow`, oninput: () => { f.reason = reason.value; } });
    const go = el("button", { type: "button", className: "primary", onclick: () => busy(go, problem, async () => { await api(`${route}/try`, { what: scene ? "line" : "script", scene, ai: f.ai, reason: f.reason, script: d.script }); v.other = (await api(route)).other; draw(); watch(); }) }, T`Make another version`);
    return el("div", { className: "try" }, aiCards(T`Which AI tries now`, f.ai, (id) => { f.ai = id; focus(`input[value="${CSS.escape(id)}"]`); }, { role: "script", hint: (a) => (a.provider === now ? T`Made the current version` : aiHint(a)), here: (id) => { f.ai = id; } }), modelCards(f.ai, (id) => { f.ai = id; focus(`.model input[value="${CSS.escape(id)}"]`); }),
      field(T`What didn't you like?`, reason, T`Optional.`), problem, el("div", { className: "foot" }, el("button", { type: "button", onclick: closed }, T`Cancel`), go));
  }

  function sceneRow(c, i) {
    const n = i + 1, all = d.script.scenes, move = (to, text) => { all.splice(i, 1); if (to !== null) all.splice(to, 0, c); d.form = null; draw(); if (text) return; box.querySelectorAll(".scene")[to].querySelector(`.do button:not(:disabled)`)?.focus(); };
    const text = (k) => { const x = grow({ value: c.screen[k] ?? "", maxLength: hand && /^t\d$/.test(k) ? 50 : 120, onkeydown: (e) => { if (e.key === "Enter") e.preventDefault(); }, oninput: () => { c.screen[k] = x.value.replace(/\s*\n\s*/g, " "); bottom(); } }); x.dataset.key = `text ${c.id} ${k}`; return el("label", { className: "tx" }, el("span", {}, SCREEN_NAMES[k] ?? (/^t\d$/.test(k) ? SCREEN_NAMES.t2 : k)), x); };
    const outside = Object.keys(c.screen).filter((k) => /^t\d$/.test(k)), inside = Object.keys(c.screen).filter((k) => !/^t\d$/.test(k)), author = authorOf(c.id);
    const icon = (name, label, onclick, disabled) => el("button", { type: "button", className: "icon", ariaLabel: label, title: label, disabled: disabled || locked, onclick }, iconOf(name));
    const line = grow({ className: "say", "data-key": `line ${c.id}`, value: c.line, maxLength: 1500, ariaLabel: T`What is said in scene ${n}`, placeholder: T`Write what is said in this scene`, oninput: () => { c.line = line.value; bottom(); } }), visual = grow({ "data-key": `visual ${c.id}`, value: c.visual, rows: 2, maxLength: 3000, placeholder: T`Optional. Without it, the AI draws what is said.`, oninput: () => { c.visual = visual.value; bottom(); } });
    return el("div", { className: "scene doc", role: "group", ariaLabel: T`Scene ${n}` }, el("span", { className: "no", ariaHidden: "true" }, String(n)),
      el("div", { className: "mid" }, line, outside.map((k) => text(k)), el("div", { className: "links" },
        el("details", { "data-key": `more ${c.id}` }, el("summary", {}, inside.length ? T`Drawing and texts` : T`Drawing`), el("div", {}, inside.map((k) => text(k)), el("label", { className: "tx" }, el("span", {}, T`Shows`), visual))),
        tryButton(c.id), author !== authorOf(null) && el("span", { className: "made" }, face(author), faceOf(author).name)), target(c.id) && tryBox(c.id)),
      el("div", { className: "do" }, icon("up", T`Move scene ${n} up`, () => move(i - 1), !i), icon("down", T`Move scene ${n} down`, () => move(i + 1), i === all.length - 1), icon("out", T`Take out scene ${n}`, () => { const back = undoTo(); move(null, true); notify(T`Scene ${n} was taken out.`, back); }, all.length === 1)));
  }
  function add() {
    const all = d.script.scenes; let n = 1; while (all.some((c) => c.id === `new${n}`)) n++;
    all.push({ id: `new${n}`, line: "", visual: "", origin: all.some((c) => c.origin === "code") ? "code" : ["image", "video", "stock"].find((o) => all.some((c) => c.origin === o)) ?? "code", screen: hand ? { t1: "", t2: "" } : {} });
    draw(); [...box.querySelectorAll(".say")].at(-1).focus();
  }
  /** Draws again without taking the person out of the field or closing what they opened. */
  function draw() {
    const f = document.activeElement, key = box.contains(f) && f.dataset.key, caret = key && f.selectionStart, opened = [...box.querySelectorAll("details[open]")].map((x) => x.dataset.key);
    const s = d.script, title = grow({ className: "t", "data-key": "title", value: s.title, maxLength: 100, ariaLabel: T`Title`, oninput: () => { s.title = title.value; bottom(); } }), text = grow({ className: "d", "data-key": "description", rows: 2, value: s.description, maxLength: 5000, ariaLabel: T`Description`, oninput: () => { s.description = text.value; bottom(); } });
    box.replaceChildren(head(authorOf(null), tryButton(null, "")), ...(target(null) ? [el("div", { className: "choosing" }, tryBox(null))] : []), el("div", { className: "doc" }, title, text, hand && el("p", { className: "hint" }, T`On the board, the words between *asterisks* are highlighted.`)),
      ...s.scenes.map(sceneRow),
      el("div", { className: "after-scenes" }, el("button", { type: "button", className: "quiet", disabled: locked || s.scenes.length >= 80, onclick: add }, T`Add scene`),
        el("details", { "data-key": "sources" }, el("summary", {}, T`Sources`, " ", el("span", { className: "hint" }, number(s.sources.length))), s.sources.length ? el("ul", { className: "sources" }, s.sources.map((f) => el("li", {}, `${f.claim}: `, sourceLink(f.url)))) : el("p", { className: "error" }, T`No sources. Check the facts before approving.`))),
      el("div", { className: "savebar" }, info, el("div", {}, discard, go), error));
    bottom();
    for (const x of box.querySelectorAll("details")) if (opened.includes(x.dataset.key)) x.open = true;
    const back = key && box.querySelector(`[data-key="${CSS.escape(key)}"]`);
    if (back) { back.focus({ preventScroll: true }); if (typeof caret === "number" && back.setSelectionRange) back.setSelectionRange(caret, caret); }
  }
  draw(); return Object.assign(box, { update: (x) => { v.other = x.other; v.authors = x.authors; draw(); } });
}

// ---------- Channels ----------
/** A simple mark for each network, drawn here. */
const NETWORK_MARKS = { youtube: '<rect x="1.500" y="4.500" width="21" height="15" rx="4.500" fill="#E0202B"/><path d="m10 8.700 5.500 3.300-5.500 3.300z" fill="#fff"/>', tiktok: '<rect x="1.500" y="1.500" width="21" height="21" rx="6" fill="#101014" stroke="#55555c"/><path d="M13 6v8.700a2.800 2.800 0 1 1-2.800-2.800M13 6c.3 2.400 1.800 3.700 4 3.900" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/>', instagram: '<rect x="1.500" y="1.500" width="21" height="21" rx="6" fill="#C22D7E"/><rect x="6" y="6" width="12" height="12" rx="3.500" fill="none" stroke="#fff" stroke-width="1.800"/><circle cx="12" cy="12" r="2.700" fill="none" stroke="#fff" stroke-width="1.800"/>' };
const networkMark = (platform) => el("img", { className: "network", src: drawing(`<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24">${NETWORK_MARKS[platform] ?? ""}</svg>`), alt: "" });
function swatchOf(colors) { const s = el("span", { className: "swatch", ariaHidden: "true" }); s.append(...colors.slice(0, 4).map((c) => { const b = el("i"); b.style.background = c; return b; })); return s; }
/** The picture of a channel: the one of its account, the one the launch kit drew, or the colors of its group. */
const channelPhoto = (g, { photo, drawing: svg } = {}, className = "") => el("span", { className: `face-of ${className}` }, photo || svg ? el("img", { src: photo ?? drawing(svg), alt: "" }) : swatchOf(g.colors));
const channelParts = (now) => el("div", { className: "seg", role: "navigation", ariaLabel: T`Channels` }, [["channels", T`Social networks`], ["channels/groups", T`Groups and styles`]].map(([hash, name]) => el("a", { href: `#${hash}`, ...(now === hash ? { ariaCurrent: "page" } : {}) }, name)));

/** The accounts of the channels in each network. */
async function channelsScreen() {
  const v0 = visit; let d = await api("networks"), tries = 0; if (v0 !== visit) return;
  const groupOf = (id) => activeOnes().find((g) => g.channels.some((c) => c.id === id)), list = el("div", { className: "stack" });
  const redraw = async () => { if (v0 !== visit) return; d = await api("networks"); if (v0 === visit) { draw(); follow(); } };
  const HOW = { kids: T`Say whether the videos are made for kids.`, hand: T`Waits for you to publish`, private: T`Goes up as private after your approval`, unlisted: T`Goes up as unlisted after your approval`, public: T`Goes out to everyone after your approval` };
  function connected(n, x) {
    const label = `${n.name}, ${x.name}, ${languageName(x.language)}`, setup = T`Set up`;
    return el("li", { className: "holder" }, el("span", { className: "face-of big" }, channelPhoto(groupOf(x.channel), { photo: x.photo, drawing: d.pictures[x.channel]?.drawing }), networkMark(n.platform)),
      el("div", { className: "who-is" }, el("h3", {}, x.name), el("p", { className: "hint" }, x.name.toLowerCase() === x.title.toLowerCase() ? languageName(x.language) : `${x.title} · ${languageName(x.language)}`),
        el("p", { className: "goes-out" }, el("span", { className: `badge ${x.how === "kids" ? "waiting" : "good"}` }, x.how === "kids" ? T`One answer missing` : T`Connected`), el("span", {}, x.how === "plan" ? n.platform === "youtube" ? T`Goes up as private and opens on its date` : T`Goes out on the date of the plan` : HOW[x.how]))),
      el("div", { className: "options" }, x.posts && el("a", { className: "button", href: `#posts/${encodeURIComponent(x.channel)}`, ariaLabel: `${T`Posts`}: ${x.title}` }, T`Posts`),
        n.through ? el("button", { type: "button", className: "quiet", ariaLabel: `${setup}: ${label}`, onclick: () => connectDialog(d, { platform: n.platform, channel: x.channel, language: x.language, now: x.name }, redraw) }, setup) : el("a", { className: `button ${x.how === "kids" ? "" : "quiet"}`, href: `#accounts/${encodeURIComponent(x.channel)}`, ariaLabel: `${setup}: ${label}` }, setup)));
  }
  function draw() {
    const f = list.contains(document.activeElement) && document.activeElement.ariaLabel;
    list.replaceChildren(...d.networks.map((n) => {
      const on = n.places, count = !on.length ? T`No account connected` : on.length === 1 ? T`1 account connected` : T`${on.length} accounts connected`;
      return el("section", { className: "card" }, el("div", { className: "network-top" }, networkMark(n.platform), el("div", {}, el("h2", {}, n.name), el("p", { className: "hint" }, n.platform === "youtube" ? T`${count} · videos and Shorts` : on.length && n.through ? T`${count} through ${n.through}` : count)), !on.length && el("button", { type: "button", ariaLabel: `${T`Connect`}: ${n.name}`, onclick: () => connectDialog(d, { platform: n.platform }, redraw) }, T`Connect`)),
        on.length > 0 && el("ul", { className: "holders" }, on.map((x) => connected(n, x))));
    }));
    if (f) list.querySelector(`[aria-label="${CSS.escape(f)}"]`)?.focus({ preventScroll: true });
  }
  /** The pictures may still be coming. */
  function follow() { if (d.looking && tries++ < 10) repeatLater(2000, async () => { if (v0 !== visit) return; try { d = await api("networks"); } catch { return; } if (v0 === visit) { draw(); follow(); } }); }
  const any = activeOnes().some((g) => g.channels.length);
  screen.replaceChildren(el("div", { className: "row" }, el("div", {}, el("h1", {}, T`Channels`), el("p", { className: "hint" }, T`Your accounts in each social network.`)), any && el("button", { type: "button", className: "primary", onclick: () => connectDialog(d, {}, redraw) }, T`Connect account`)), channelParts("channels"),
    any ? list : el("section", { className: "card body" }, el("p", {}, T`Create a channel first. Then connect its accounts here.`), el("div", {}, el("a", { className: "button primary", href: "#channels/groups" }, T`Groups and styles`))));
  draw(); follow();
}
/** Connects an account to a channel. YouTube asks on its own page; TikTok and Instagram come from Buffer. "now" is the name of the one in use. */
function connectDialog(d, at, redraw) {
  const channels = activeOnes().flatMap((g) => g.channels), fixed = Boolean(at.now), nets = d.networks, S = { platform: at.platform ?? nets[0].platform, account: null };
  const channel = el("select", { onchange: () => { fillLanguages(); show(); } }, channels.map((c) => el("option", { value: c.id, selected: c.id === at.channel }, c.name))), language = el("select", { onchange: () => show() }), accounts = el("div"), net = () => nets.find((n) => n.platform === S.platform);
  const fillLanguages = () => { const mine = channels.find((c) => c.id === channel.value)?.languages ?? []; language.replaceChildren(...[...new Set([at.channel === channel.value && at.language, ...mine, ...Object.keys(options.languages)].filter(Boolean))].map((l) => el("option", { value: l, selected: l === (at.channel === channel.value ? at.language : mine[0]) }, languageName(l)))); };
  let found = null;
  async function show() {
    const n = net(), mine = S.platform; S.account = null;
    if (n.missing) return accounts.replaceChildren(el("p", { className: "hint" }, n.through ? T`Connect Buffer first, on the Posts screen.` : T`Needs setup: ${known(n.missing)}. The steps are in the README, under "Publish on ${n.name}".`), ...(n.through ? [el("a", { className: "button", href: "#posts", onclick: () => dialog.close() }, T`Open Posts`)] : []));
    if (!n.through) return accounts.replaceChildren(el("p", { className: "hint" }, T`YouTube opens to ask for your permission. Choose the channel there.`));
    accounts.replaceChildren(el("p", { className: "hint", role: "status" }, T`Looking for the accounts in Buffer…`));
    try { found ??= await api("networks/outside"); } catch (e) { if (mine === S.platform) accounts.replaceChildren(el("p", { className: "error", role: "alert" }, e.message)); return; }
    if (mine !== S.platform) return;
    const l = found.filter((x) => x.platform === mine), own = l.find((x) => x.used.some((u) => u.channel === at.channel && u.language === at.language)); S.account = own?.id ?? null;
    accounts.replaceChildren(l.length ? cards(T`Account in Buffer`, l.map((x) => { const other = x.used.find((u) => u.channel !== channel.value || u.language !== language.value); return { value: x.id, name: x.name, off: x.problem && known(x.problem), hint: x === own ? T`In use` : other ? T`Used by ${`${other.title}, ${languageName(other.language)}`}` : null }; }), S.account, (id) => { S.account = id; touched = true; }) : el("p", { className: "hint" }, T`This network isn't in Buffer yet.`));
  }
  fillLanguages();
  openDialog(fixed ? `${net().name}: ${at.now}` : T`Connect account`, [
    !fixed && cards(T`Social network`, nets.map((n) => ({ value: n.platform, name: n.name, face: networkMark(n.platform) })), S.platform, (p) => { S.platform = p; show(); }),
    !fixed && field(T`Channel`, channel), !fixed && field(T`Language of the videos`, language), accounts,
  ], async () => {
    const n = net(), where = { platform: S.platform, language: language.value }, route = `accounts/${encodeURIComponent(channel.value)}`;
    if (n.missing) throw new Error(n.through ? T`Connect Buffer first, on the Posts screen.` : `${known(n.missing)}.`);
    if (!n.through) { const { url } = await api(`${route}/connect`, where); location.href = url; return new Promise(() => {}); }
    if (!S.account) throw new Error(T`Choose the account.`);
    await api(`${route}/link`, { ...where, account: S.account }); return T`${found.find((x) => x.id === S.account).name} is connected.`;
  }, fixed && (async () => {
    if (!confirm(T`Disconnect ${at.now}? Published videos stay on ${net().name}.`)) return;
    try { await api(`accounts/${encodeURIComponent(at.channel)}/disconnect`, { platform: at.platform, language: at.language }); await redraw(); notify(T`${at.now} was disconnected.`); } catch (e) { notify(e.message); }
  }), redraw, { save: fixed ? T`Save` : T`Connect`, other: T`Disconnect` });
  show();
}
async function groupsScreen() {
  const v0 = visit; let pictures = {}; try { ({ pictures } = await api("networks")); } catch { /* the colors take the place of the pictures */ } if (v0 !== visit) return;
  const groups = activeOnes(), outside = options.groups.flatMap((g) => g.archived ? [{ kind: "groups", id: g.id, name: g.name, hint: T`group and its channels` }] : g.channels.filter((c) => c.archived).map((c) => ({ kind: "channels", id: c.id, name: c.name, hint: T`channel in ${g.name}` })));
  const archiveItem = async (kind, id, name, yes) => {
    try { await api(`${kind}/${encodeURIComponent(id)}/archive`, { archived: yes }); await reload(); groupsScreen(); notify(yes ? T`${name} was archived.` : T`${name} was restored.`, yes ? () => archiveItem(kind, id, name, false) : null); }
    catch (e) { notify(e.message); }
  };
  screen.replaceChildren(
    el("div", { className: "row" }, el("div", {}, el("h1", {}, T`Channels`), el("p", { className: "hint" }, T`The group sets the style. Its channels follow it.`)), el("button", { type: "button", className: "primary", onclick: () => groupDialog() }, T`New group`)), channelParts("channels/groups"),
    ...(groups.length ? groups.map((g) => {
      return el("section", { className: "card" },
        el("div", { className: "row group-top" }, swatchOf(g.colors), el("div", {}, el("h2", {}, g.name), el("p", { className: "hint" }, g.tone)), el("div", { className: "options" }, el("button", { type: "button", ariaLabel: T`Add channel to ${g.name}`, onclick: () => channelDialog(g) }, T`Add channel`), el("button", { type: "button", className: "quiet", ariaLabel: T`Edit group ${g.name}`, onclick: () => groupDialog(g, archiveItem) }, T`Edit`))),
        el("ul", { className: "channels" }, g.channels.length ? g.channels.map((c) => el("li", {}, el("div", { className: "with-photo" }, channelPhoto(g, pictures[c.id]), el("div", {}, el("h3", {}, c.name), el("p", { className: "hint" }, `${c.languages.map(languageName).join(", ")} · ${c.platforms.map((d) => options.platforms[d]?.name ?? d).join(", ")}${c.style ? ` · ${styleOf(c.style)?.name ?? T`own style`}` : c.tone || c.visual ? ` · ${T`own style`}` : ""}`))), el("div", { className: "options" }, el("a", { className: "button", href: `#kit/${encodeURIComponent(c.id)}`, ariaLabel: T`Launch kit for ${c.name}` }, T`Launch kit`), el("button", { type: "button", className: "quiet", ariaLabel: T`Edit channel ${c.name}`, onclick: () => channelDialog(g, c, archiveItem) }, T`Edit`)))) : el("li", {}, el("p", { className: "hint" }, T`No channels yet.`))));
    }) : [el("div", { className: "card body" }, el("p", {}, T`Create the first group, such as Cooking or Technology, and put your channels in it.`))]),
    ...(outside.length ? [el("details", {}, el("summary", {}, T`Archived (${outside.length})`), el("ul", { className: "channels card" }, outside.map((x) => el("li", {}, el("div", {}, x.name, el("p", { className: "hint" }, x.hint)), el("div", { className: "options" }, el("button", { type: "button", className: "quiet", ariaLabel: T`Delete ${x.name}`, onclick: async () => { if (!confirm(T`Delete ${x.name} for good? This can't be undone.`)) return; try { await api(`${x.kind}/${encodeURIComponent(x.id)}/delete`, {}); await reload(); await groupsScreen(); notify(T`${x.name} was deleted.`); } catch (e) { notify(e.message); } } }, T`Delete`), el("button", { type: "button", ariaLabel: T`Restore ${x.name}`, onclick: () => archiveItem(x.kind, x.id, x.name, false) }, T`Restore`))))))] : []),
  );
}

/** True while the open form has changes that weren't saved. */
let touched = false;
const canLeave = () => !((dialog.open && touched) || touchedDeck) || confirm(T`Discard your changes?`);
function openDialog(title, fields, saveForm, archive, redraw = groupsScreen, { save = T`Save`, other = T`Archive` } = {}) {
  touched = false;
  const error = el("p", { className: "error", role: "alert" }), button = el("button", { type: "submit", className: "primary" }, save);
  const closeDialog = () => { if (canLeave()) dialog.close(); };
  dialog.replaceChildren(el("form", { noValidate: true, oninput: () => { touched = true; }, onsubmit: (e) => { e.preventDefault(); busy(button, error, async () => { const text = await saveForm(); dialog.close(); await reload(); redraw(); notify(text); }); } },
    el("div", { className: "body" }, el("h2", { id: "dialog-title" }, title), fields, error),
    el("div", { className: "footer" }, archive ? el("div", {}, el("button", { type: "button", className: "quiet", onclick: () => { dialog.close(); archive(); } }, other)) : el("div"), el("div", { className: "options" }, el("button", { type: "button", onclick: closeDialog }, T`Cancel`), button))));
  dialog.oncancel = (e) => { e.preventDefault(); closeDialog(); };
  dialog.showModal();
  dialog.querySelector("input[type=text], textarea")?.focus();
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
  const usual = styleChoice(T`Usual style`, { name: T`Follow the group, or the look written below`, picture: null }, c?.style);
  usual.append(el("p", { className: "hint" }, T`Each video can use another one.`));
  const character = el("textarea", { rows: 3, maxLength: 1000, value: c?.character ?? "", placeholder: T`Lia, about 10 years old, short curly black hair, round glasses, yellow raincoat, red boots` });
  const style = el("details", { open: Boolean(c && (c.tone || c.visual || c.rules.length || c.style || c.character)) }, el("summary", {}, T`Own style`, " ", el("span", { className: "hint" }, T`empty follows the group`)), el("div", { className: "body" }, usual, field(T`Character`, character, T`Optional. It is drawn once, and every animated scene uses the same drawing.`), field(T`Tone`, tone), field(T`Visual`, visual, T`Used when there is no usual style.`), field(T`Extra rules`, rules, T`One per line. Added to the group's rules.`)));
  openDialog(c ? T`Edit ${c.name}` : T`New channel in ${g.name}`, [
    !c && assistant(T`Only desserts, in under a minute`, name, g.id, (s) => { name.value = s.name; tone.value = s.tone; visual.value = s.visual; rules.value = s.rules.join("\n"); style.open = Boolean(s.tone || s.visual || s.rules.length); }),
    field(T`Channel name`, name), c && field(T`Group`, group), languages, networks,
    style,
  ], async () => {
    if (!name.value.trim()) refuse(name, T`Fill in the channel name.`);
    // The language that was already the original stays first.
    const chosen = languages.read(), before = (c?.languages ?? []).filter((x) => chosen.includes(x));
    await api(c ? `channels/${encodeURIComponent(c.id)}` : "channels", { group: c ? group.value : g.id, name: name.value, languages: [...before, ...chosen.filter((x) => !before.includes(x))], platforms: networks.read(), tone: tone.value, visual: visual.value, rules: rows(rules.value), style: usual.read()[0], character: character.value });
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
  /** The card stays where it is, under the person's finger. The new order comes the next time the screen opens. */
  const favorite = async (s, yes) => {
    const mark = (on) => { s.favorite = on; screen.querySelector(`[data-star="${s.id}"]`)?.setAttribute("aria-pressed", on); };
    mark(yes);
    try { await api(`${route(s)}/favorite`, { favorite: yes }); await reload(); notify(yes ? T`${s.name} is a favorite. It comes first when you choose a style.` : T`${s.name} is no longer a favorite.`, () => favorite(s, !yes)); } catch (e) { mark(!yes); notify(e.message); }
  };
  const card = (s) => {
    const star = el("button", { type: "button", className: "icon star", ariaLabel: T`Favorite ${s.name}`, title: T`Favorite ${s.name}`, ariaPressed: String(s.favorite), "data-star": s.id, onclick: () => favorite(s, !s.favorite) }, iconOf("star"));
    const error = el("p", { className: "error", role: "alert" }, s.problem && !s.drawing ? T`The example couldn't be drawn. ${known(s.problem)}` : "");
    const draw = el("button", { type: "button", ariaLabel: s.example ? T`Redraw the example of ${s.name}` : T`Draw the example of ${s.name}`, disabled: s.drawing, onclick: () => busy(draw, error, async () => { await api(`${route(s)}/example`, {}); await redraw(); notify(T`Drawing the example. It takes several minutes, and you can leave this page.`); }) }, s.drawing ? T`Drawing…` : s.example ? T`Redraw example` : T`Draw example`);
    return el("li", { className: "card style" }, pictureOf(s) ? el("img", { className: "sample", src: pictureOf(s), alt: T`Scene drawn in the style ${s.name}` }) : el("div", { className: "sample empty" }, el("p", { className: "hint" }, s.drawing ? T`Drawing the example. It takes several minutes.` : T`No example yet`)), star,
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
  const handwritten = el("input", { type: "checkbox", checked: Boolean(s?.handwritten) }), globe = el("input", { type: "checkbox", checked: Boolean(s?.globe) });
  // They are two ways of showing the words, so one turns the other off.
  handwritten.addEventListener("change", () => { if (handwritten.checked) globe.checked = false; }); globe.addEventListener("change", () => { if (globe.checked) handwritten.checked = false; });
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
    el("label", { className: "check" }, handwritten, T`Words handwritten in the drawing, instead of captions`),
    el("label", { className: "check" }, globe, T`Animated globe under the scenes, with big words and drawings in panels`),
  ], async () => {
    if (!name.value.trim()) refuse(name, T`Fill in the name.`);
    if (!visual.value.trim()) refuse(visual, T`Describe the look.`);
    await api(existing ? `styles/${encodeURIComponent(s.id)}` : "styles", { name: name.value, visual: visual.value, guide: guide.value, colors: ownColors.checked ? inputs.map((c) => c.value.toUpperCase()) : [], credit, handwritten: handwritten.checked, globe: globe.checked });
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
      kids, field(T`When a video is approved`, auto, onCalendar ? T`The plan in Posts is on: the videos go up private and open to everyone on their dates.` : T`If you skip the publishing approval in a request, this happens without asking you.`), error, el("div", {}, saveIt));
  };
  const { rhythms } = await api("agenda"), onCalendar = rhythms.some((r) => r.channel === id && r.on), byHand = Object.entries(options.platforms).filter(([k, d]) => !c.platforms.some((p) => p.platform === (d.account ?? k))).map(([, d]) => d.name);
  screen.replaceChildren(el("div", {}, el("a", { className: "back", href: "#channels" }, T`Back to channels`), el("h1", {}, T`Publishing: ${c.name}`), el("p", { className: "hint" }, T`Each language can go to its own account.`)),
    ...(c.problem ? [el("p", { className: "error card body", role: "alert" }, known(c.problem))] : []),
    ...c.platforms.map((p) => { const name = options.platforms[p.platform].name; return el("section", { className: "card" }, el("h2", { className: "part" }, listOf(Object.entries(options.platforms).filter(([k, d]) => (d.account ?? k) === p.platform).map(([, d]) => d.name))), p.missing && el("p", { className: "account" }, T`Needs setup: ${known(p.missing)}. The steps are in the README, under "Publish on ${name}".`), p.accounts.map((a) => row(p, name, a))); }),
    el("section", { className: "card body" }, el("h2", {}, listOf(byHand)), el("p", {}, T`TikTok and Instagram connect on the Posts screen. Without that, upload by hand: each finished video has the file and the texts ready to download.`), el("div", {}, el("a", { className: "button", href: `#posts/${encodeURIComponent(id)}` }, T`Open Posts`))));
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
  const top = el("div", {}, el("a", { className: "back", href: "#channels/groups" }, T`Back to channels`), el("h1", {}, T`Launch kit: ${d.name}`), el("p", { className: "hint" }, T`You open the accounts. What to paste and upload is here.`));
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
const isWorking = (v) => v.active || v.queued || Boolean(v.waiting);
/** A video whose step waits for a free AI: what happens next and how not to wait. "act" runs the choice of the person. */
function waitingBox(v, act) {
  const { retry, spent, deadline, then } = v.waiting, route = `videos/${encodeURIComponent(v.id)}`, wrong = el("p", { className: "error", role: "alert" });
  const button = (text, path, cssClass = "") => { const b = el("button", { type: "button", className: cssClass, "data-key": `${path} ${v.id}`, ariaLabel: `${text}: ${v.title ?? v.topic ?? v.request.topic}`, onclick: () => busy(b, wrong, () => act(() => api(`${route}/${path}`, {}))) }, text); return b; };
  return el("div", { className: "holding" }, el("div", { className: "waitline", role: "status" }, iconOf("clock"), el("div", {}, el("strong", {}, T`Waiting for a free AI`),
    el("p", { className: "hint" }, [spent ? T`Today's free requests are used up.` : T`They are all crowded.`, retry === null ? T`Choose what to do.` : T`Next try around ${retry - Date.now() < 12 * 3_600_000 ? hour(retry) : formatDate(retry)}.`, retry !== null && deadline && then && T`If it doesn't work by ${hour(deadline)}, ${then} does it.`].filter(Boolean).join(" ")))),
    wrong, el("div", { className: "foot" }, button(T`Try now`, "resume"), then && button(T`Hand it to ${then}`, "pass", "primary")));
}
/** Status in words. "stopped" is a video nobody is working on now, as after closing the terminal. */
function state(v) {
  if (v.status === "ready") return { kind: "good", text: T`Ready` };
  if (v.status === "waiting") return { kind: "waiting", text: ASKS[v.step] ?? T`Waiting for you` };
  if (v.active) return { kind: "", text: T`Working: ${lower(STEPS[v.step])}` };
  if (v.waiting) return { kind: v.waiting.retry === null ? "waiting" : "", text: T`Waiting for a free AI` };
  if (v.queued) return { kind: "", text: T`In line` };
  if (v.stage === "ready") return { kind: "", text: T`Ready to create` };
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
/** How many wait for a decision, on the menu and on the tab of the browser. */
const updateCount = (l) => { const n = l.filter((v) => v.status === "waiting").length; document.querySelector('nav a[href="#today"] span').textContent = n ? `${T`Today`} (${n})` : T`Today`; document.title = `${n ? `(${n}) ` : ""}${document.title.replace(/^\(\d+\) /, "")}`; };

const sourceLink = (u) => { try { return ["http:", "https:"].includes(new URL(u).protocol) ? el("a", { href: u, target: "_blank", rel: "noreferrer" }, u) : u; } catch { return u; } };

/** What was typed in the search, kept while going in and out of the videos. */
let looking = { text: "", show: "all" };
const plain = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
async function videosScreen() {
  const v0 = visit, PAGE = 30;
  let before = "", all = [], most = PAGE, lines = new Map();
  const list = el("ul", { className: "channels" }), foot = el("div", { className: "none" }), found = el("p", { className: "sr-only", role: "status" });
  const line = (v) => {
    const b = bar(T`Progress`), number = el("strong"), text = el("span", { className: "hint" });
    const set = (x) => { b.set(x.work.percent / 100); number.textContent = percent(x.work.percent / 100); text.textContent = [partText(x), leftText(x)].filter(Boolean).join(" · "); };
    set(v); lines.set(v.id, set);
    return el("div", { className: "progress live" }, el("div", { className: "progress-row" }, b.node, number), text);
  };
  const load = () => api(looking.show === "discarded" ? "videos?discarded=1" : "videos");
  const back = (v) => { const wrong = el("p", { className: "error", role: "alert" }), b = el("button", { type: "button", className: "over", ariaLabel: `${T`Bring it back`}: ${nameOf(v)}`, onclick: () => busy(b, wrong, async () => { await api(`videos/${encodeURIComponent(v.id)}/discard`, { on: false }); before = ""; await refresh(); notify(T`The video is back.`); }) }, T`Bring it back`); return [b, wrong]; };
  const draw = () => {
    const words = plain(looking.text).split(/\s+/).filter(Boolean), l = all.filter((v) => (looking.show !== "ready" || v.status === "ready") && (looking.show !== "going" || v.status !== "ready") && words.every((w) => plain(`${nameOf(v)} ${v.channel}`).includes(w)));
    const focused = list.contains(document.activeElement) && document.activeElement.getAttribute("href"); lines = new Map();
    list.replaceChildren(...l.slice(0, most).map((v) => el("li", { className: "linked" }, el("div", {}, el("h3", {}, el("a", { href: `#video/${encodeURIComponent(v.id)}` }, nameOf(v))), el("p", { className: "hint" }, `${v.channel} · ${formatDate(v.created)}`)), looking.show === "discarded" ? back(v) : badge(v), v.active && v.work && line(v))));
    foot.replaceChildren(...(l.length > most ? [el("button", { type: "button", onclick: () => { most += PAGE; draw(); list.children[most - PAGE]?.querySelector("a").focus(); } }, T`Show ${Math.min(PAGE, l.length - most)} more`)] : l.length ? [] : [el("p", { className: "hint" }, looking.text ? T`No video with these words.` : looking.show === "discarded" ? T`Nothing discarded.` : T`Your videos show up here, from script to finished files.`)]));
    foot.hidden = !foot.childElementCount; found.textContent = looking.text ? videoCount(l.length) : "";
    if (focused) list.querySelector(`a[href="${CSS.escape(focused)}"]`)?.focus();
  };
  const refresh = async () => {
    const answer = await load(), now = JSON.stringify(answer.map(({ work, ...x }) => x));
    if (v0 !== visit) return;
    all = answer; if (looking.show !== "discarded") updateCount(all);
    if (now !== before) { before = now; draw(); } else for (const v of all) if (v.work) lines.get(v.id)?.(v);
    repeatLater(all.some(isWorking) ? 4000 : 20_000, () => refresh().catch((e) => { notify(e.message); repeatLater(10_000, refresh); }));
  };
  const search = el("input", { type: "search", value: looking.text, placeholder: T`Search by title or channel`, ariaLabel: T`Search videos`, oninput: () => { looking.text = search.value; most = PAGE; draw(); } });
  const show = choice(T`Show`, [["all", T`All`], ["going", T`In progress`], ["ready", T`Finished`], ["discarded", T`Discarded`]].map(([value, name]) => ({ value, name })), [looking.show], { changed: ([v]) => { looking.show = v; most = PAGE; before = ""; refresh().catch((e) => notify(e.message)); } });
  show.classList.add("segmented"); show.querySelector("legend").className = "sr-only";
  screen.replaceChildren(el("h1", {}, T`Videos`), el("div", { className: "finder" }, search, show, found), el("section", { className: "card" }, list, foot));
  await refresh();
}
/** On a phone, what is set up once stays behind one button of the menu. */
function settingsScreen() {
  const item = (hash, name, text) => { const icon = document.querySelector(`nav a[href="#${hash}"] svg`).cloneNode(true); return el("li", { className: "linked" }, el("span", { className: "ic" }, icon), el("div", {}, el("h3", {}, el("a", { href: `#${hash}` }, name)), el("p", { className: "hint" }, text))); };
  screen.replaceChildren(el("h1", {}, T`Settings`), el("section", { className: "card" }, el("ul", { className: "channels setup-list" }, item("posts", T`Posts`, T`What goes out on each day`), item("channels", T`Channels`, T`The channels, their languages and accounts`), item("styles", T`Styles`, T`How the videos are drawn`), item("ais", T`AIs`, T`Who writes, draws and reviews`),
    el("li", { className: "linked" }, el("span", { className: "ic" }, document.querySelector("#theme svg").cloneNode(true)), el("div", {}, el("h3", {}, el("button", { type: "button", popoverTargetElement: document.getElementById("appearance") }, T`Theme`)), el("p", { className: "hint" }, T`Light, dark and the colors of the screens`))))));
}

// ---------- Queue ----------
/** The title from the script. Before it, the topic. */
const nameOf = (v) => v.title ?? v.topic;
const TABS = [["preparing", T`Preparing`], ["approve", T`To approve`], ["ready", T`Ready to go`], ["creating", T`Creating`]];
const ICONS = { bring: "M12 16V4M7 9l5-5 5 5M5 20h14", star: "m12 3.500 2.600 5.300 5.900.900-4.250 4.100 1 5.800L12 16.900l-5.250 2.700 1-5.800L3.500 9.700l5.900-.900z", clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7.500V12l3 2", grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01", up: "m6 14 6-6 6 6", down: "m6 10 6 6 6-6", next: "m10 6 6 6-6 6", out: "M7 7l10 10M17 7 7 17", plus: "M12 5v14M5 12h14", check: "m6 12.500 4 4 8-9", alert: "M12 7v6M12 16.500h.010M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" };
const iconOf = (name) => drawIcon(ICONS[name]);
function drawIcon(path) {
  const NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg"), p = document.createElementNS(NS, "path");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); p.setAttribute("d", path); s.append(p);
  return s;
}
const videoCount = (n) => (n === 1 ? T`1 video` : T`${n} videos`);
/** Ready videos marked to go to the line. */
const chosen = new Set();
let queueTab;

/** Economy mode: what goes to the free AIs, and what to do when they are crowded. "changed" runs after each choice. */
function economyCard(changed) {
  const card = el("section", { className: "card eco" }), left = el("div", { className: "quota" }); let today = null;
  const roles = [["translation", T`Translation`, T`Works well`], ["review", T`Review`, T`Works well`], ["scenes", T`Drawing`, T`Much simpler result`], ["script", T`Script`, T`The web search is charged`]];
  const send = async (x) => { try { options.flow = await api("flow", { economy: x }); } catch (e) { notify(e.message); } draw(); changed(); };
  /** One request for each thing the free AIs do, with some room for second tries. */
  const each = () => { const on = options.flow.economy.roles, langs = Math.max(1, ...activeOnes().flatMap((g) => g.channels.map((c) => c.languages.length))); return Math.max(1, (on.includes("review") ? 1 : 0) + (on.includes("translation") ? langs - 1 : 0) + (on.includes("scenes") ? 7 : 0)) * 1.5; };
  function quota() {
    left.hidden = !today; if (!today) return;
    const b = bar(T`Free requests today`), rest = Math.max(0, today.limit - today.used), n = Math.floor(rest / each()); b.set(Math.min(1, today.used / today.limit));
    left.replaceChildren(el("div", { className: "row" }, el("span", {}, T`Free requests today`), el("strong", {}, T`${number(today.used)} of ${number(today.limit)}`)), b.node,
      el("p", { className: "hint" }, [n > 1 ? T`Enough for about ${number(n)} more videos.` : n ? T`Enough for about 1 more video.` : T`Almost none left for today.`, T`They come back at ${hour(today.resets)}.`].join(" ")));
  }
  function draw() {
    const f = document.activeElement, focus = card.contains(f) && (f.dataset.key ?? f.value), e = options.flow.economy, off = !e.on && e.problem;
    card.replaceChildren(...[el("label", { className: "switch" }, el("span", {}, el("b", {}, T`Economy mode`), el("small", {}, T`Uses free AIs and waits when they are crowded. It takes longer and saves your plan.`)), el("input", { type: "checkbox", role: "switch", "data-key": "economy", checked: e.on, disabled: Boolean(off), onchange: (x) => send({ on: x.target.checked }) })),
      e.problem && el("p", { className: "hint problem" }, known(e.problem), " ", el("a", { href: "#ais/list" }, T`Open AIs`)),
      e.on && !e.problem && el("div", { className: "in" }, el("fieldset", {}, el("legend", {}, T`What goes to the free AIs`), el("div", { className: "opts" }, roles.map(([k, name, hint]) => el("label", { className: "opt" },
        el("input", { type: "checkbox", "data-key": `eco ${k}`, checked: e.roles.includes(k), disabled: k === "script", onchange: (x) => send({ roles: x.target.checked ? [...e.roles, k] : e.roles.filter((r) => r !== k) }) }), el("span", {}, el("b", {}, name), el("small", {}, hint)), el("i", { className: "mark" }, iconOf("check")))))),
        cards(T`If they are all crowded`, [{ value: "hour", name: T`Wait 1 hour`, hint: e.then ? T`Then ${e.then} does it` : T`Then it asks you` }, { value: "day", name: T`Wait until it works`, hint: T`It may take a day` }, { value: "ask", name: T`Ask me`, hint: T`The video stops there` }], e.wait, (wait) => send({ wait })), left)].filter(Boolean));
    quota(); if (focus) card.querySelector(`[data-key="${CSS.escape(focus)}"], input[value="${CSS.escape(focus)}"]`)?.focus();
  }
  draw(); api("free-today").then((x) => { today = x; quota(); }, () => {});
  return { card, draw };
}

async function queueScreen(tab) {
  const v0 = visit;
  let now = await api("queue"), before = "", dragging = false, live = () => {};
  if (v0 !== visit) return;
  const of = (stage) => now.videos.filter((v) => v.stage === stage), old = (a, b) => a.created.localeCompare(b.created);
  const queueLine = () => of("creating").filter((v) => v.queued && !v.waiting).sort((a, b) => a.place - b.place);
  if (TABS.some(([k]) => k === tab)) queueTab = tab;
  queueTab ??= ["creating", "approve", "ready"].find((k) => of(k).length) ?? "preparing";

  const link = (v) => `#video/${encodeURIComponent(v.id)}`, title = (v) => el("h3", {}, el("a", { href: link(v) }, nameOf(v)));
  const about = (v) => [v.channel, styleOf(v.style)?.name, span(v.duration)].filter(Boolean).join(" · ");
  const icon = (key, name, label, onclick, more = {}) => el("button", { type: "button", className: "icon", ariaLabel: label, title: label, "data-key": key, onclick, ...more }, iconOf(name));
  /** Sends a change and shows the answer. "back" undoes it. */
  const change = async (action, body, text, back) => {
    try { now = await api(`queue/${action}`, body); if (v0 !== visit) return; draw(); if (text) notify(text, back); }
    catch (e) { notify(e.message); await refresh().catch(() => {}); }
  };
  const reorder = (ids, text, focus) => { const was = queueLine().map((v) => v.id); return change("order", { ids }, text, text && (() => change("order", { ids: was }))).then(() => focus && screen.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus()); };
  const move = (v, to, text, focus) => { const ids = queueLine().map((x) => x.id).filter((x) => x !== v.id); ids.splice(to, 0, v.id); return reorder(ids, text, focus); };

  /** Follows the pointer; the other rows make room. The keyboard uses the arrows. */
  function draggable(row, grip, v, i, list) {
    grip.addEventListener("keydown", (e) => { const d = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (!d || i + d < 0 || i + d >= queueLine().length) return; e.preventDefault(); move(v, i + d, "", `grip ${v.id}`); });
    grip.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault(); grip.setPointerCapture(e.pointerId); dragging = true; row.classList.add("dragging");
      const y = e.clientY, height = row.offsetHeight, others = [...list.children]; let to = i;
      const follow = (m) => {
        const d = m.clientY - y; row.style.transform = `translateY(${d}px)`; to = Math.max(0, Math.min(others.length - 1, i + Math.round(d / height)));
        others.forEach((o, k) => { if (o !== row) o.style.transform = k > i && k <= to ? `translateY(${-height}px)` : k < i && k >= to ? `translateY(${height}px)` : ""; });
      };
      const drop = (m) => { grip.removeEventListener("pointermove", follow); grip.removeEventListener("pointerup", drop); grip.removeEventListener("pointercancel", drop); dragging = false; if (m.type === "pointerup" && to !== i) move(v, to); else draw(); };
      grip.addEventListener("pointermove", follow); grip.addEventListener("pointerup", drop); grip.addEventListener("pointercancel", drop);
    });
  }
  const head = (name, hint, ...buttons) => el("div", { className: "row part-row" }, el("div", {}, el("h2", {}, name), hint), ...buttons);
  const none = (text) => el("p", { className: "hint none" }, text);
  const failed = (v) => el("li", {}, el("div", {}, title(v), el("p", { className: "error" }, known((v.detail ?? "").replace(/ Raise it with: .*/, "")) || T`This video stopped halfway. What was already done is saved.`)), el("a", { className: "button", href: link(v) }, T`See and resume`));
  const waiting = (v) => el("li", { className: "holds" }, el("div", {}, title(v), el("p", { className: "hint" }, `${v.channel} · ${STEPS[v.step]} · ${percent((v.work?.percent ?? 0) / 100)}`)), waitingBox(v, async (go) => { await go(); await refresh(); }));
  // A long line goes on for days, so the hour alone would look like today.
  const today = (s) => new Date(Date.now() + s * 1000).toDateString() === new Date().toDateString(), later = (s) => lower(dayText(Date.now() + s * 1000));
  const waitText = () => now.until && T`Your Claude plan reached its limit. The work goes on by itself around ${hour(now.until)}.`;

  /** Another look for videos that weren't drawn yet. They come marked, and the list opens to leave some out. */
  function styleDialog(l) {
    const uses = (id) => l.filter((v) => (v.style ?? "") === id).length, off = new Set(), same = [...new Set(l.map((v) => v.style ?? ""))].sort((a, b) => uses(b) - uses(a))[0], marked = () => l.filter((v) => !off.has(v.id));
    let picked = same;
    const count = el("summary"), show = () => { const n = marked().length; dialog.querySelector("h2").textContent = n === 1 ? T`Change the style of 1 video` : T`Change the style of ${number(n)} videos`; count.textContent = T`${number(n)} of ${number(l.length)} videos marked`; };
    const all = el("button", { type: "button", className: "quiet", onclick: () => { const none = off.size < l.length; for (const v of l) if (none) off.add(v.id); else off.delete(v.id); for (const x of boxes) x.checked = !none; show(); } }, T`Mark or unmark all`);
    const boxes = l.map((v) => el("input", { type: "checkbox", checked: true, onchange: (e) => { if (e.target.checked) off.delete(v.id); else off.add(v.id); show(); } })), problem = el("p", { className: "error", role: "alert" });
    const styles = styleChoice(T`New style`, { name: T`Same as the channel`, hint: T`Style of each channel`, picture: null }, same, { missing: (s) => (s.globe && s.id !== same ? T`Needs another script` : null), changed: (v) => { picked = v; problem.textContent = ""; } });
    openDialog(T`Change style`, [el("p", { className: "hint" }, T`The script and the narration stay the same. Only the drawing changes.`), styles,
      l.length > 1 && el("details", { className: "which" }, count, all, el("ul", {}, l.map((v, i) => el("li", {}, el("label", { className: "check" }, boxes[i], nameOf(v)))))), problem],
    async () => {
      const ids = marked().map((v) => v.id);
      if (!ids.length) throw new Error(T`Mark at least one video.`);
      if (ids.every((id) => (l.find((v) => v.id === id).style ?? "") === picked)) throw new Error(T`Choose a style different from the current one.`);
      now = await api("queue/style", { ids, style: picked }); ids.forEach((x) => chosen.delete(x));
      const name = picked ? styleOf(picked).name : T`Same as the channel`;
      return ids.length === 1 ? T`1 video changed style: ${name}.` : T`${number(ids.length)} videos changed style: ${name}.`;
    }, null, () => { if (v0 === visit) draw(); }, { save: T`Use this style` });
    show();
  }
  /** What wasn't drawn yet, and isn't being drawn now. */
  const undrawn = () => queueLine().filter((v) => v.step === "scenes" && v.status === "pending");

  const panels = {
    preparing() {
      const l = of("preparing").sort((a, b) => b.active - a.active || old(a, b)), rows = new Map();
      live = () => { for (const v of now.videos) rows.get(v.id)?.(v); };
      return el("section", { className: "card" }, head(T`Preparing`, el("p", { className: "hint" }, waitText() || T`Scripts and narrations move on while the videos are created.`)),
        l.length ? el("ul", { className: "channels" }, l.map((v) => {
          if (v.waiting) return waiting(v);
          if (!v.active && !v.queued) return failed(v);
          const b = bar(T`Progress`), set = (x) => b.set(x.work ? x.work.percent / 100 : 0); set(v); rows.set(v.id, set);
          return el("li", { className: v.active ? "live" : "" }, el("div", {}, title(v), el("p", { className: "hint" }, v.active ? STEPS[v.step] : T`In line`)), v.active && el("div", { className: "short" }, b.node));
        })) : none(T`Nothing being prepared. Add topics to start.`));
    },
    approve() {
      const l = of("approve").sort((a, b) => (a.step === "script") - (b.step === "script") || old(a, b));
      return el("section", { className: "card" }, head(T`To approve`, el("p", { className: "hint" }, T`Nothing here moves on until you decide.`), l.length > 1 && el("a", { className: "button", href: "#today" }, T`Decide one by one`)),
        l.length ? el("ul", { className: "channels" }, l.map((v) => el("li", {}, el("div", {}, title(v), el("p", { className: "hint" }, `${STEPS[v.step === "score" ? "generate" : v.step]} · ${about(v)}`)),
          v.step === "script" ? el("a", { className: "button", href: `${link(v)}/script`, ariaLabel: T`Read the script: ${nameOf(v)}` }, T`Read script`) : el("a", { className: "button", href: link(v), ariaLabel: `${v.step === "preview" ? T`Watch preview` : T`Watch video`}: ${nameOf(v)}` }, v.step === "preview" ? T`Watch preview` : T`Watch video`))))
          : none(T`All approved. The next scripts and previews show up here.`));
    },
    ready() {
      const l = of("ready").sort(old), marked = l.filter((v) => chosen.has(v.id));
      const send = async () => { const ids = marked.map((v) => v.id); await change("send", { ids }, ids.length === 1 ? T`1 video went to the end of the line.` : T`${ids.length} videos went to the end of the line.`, () => change("remove", { ids })); ids.forEach((x) => chosen.delete(x)); if (v0 === visit) draw(); };
      return el("section", { className: "card" }, head(T`Videos ready to create`, el("p", { className: "hint" }, T`Script approved and narration recorded. Nothing is drawn until you send it.`),
        l.length > 1 && marked.length < l.length && el("button", { type: "button", className: "quiet", "data-key": "mark", onclick: () => { l.forEach((v) => chosen.add(v.id)); draw(); } }, T`Mark all`),
        l.length > 0 && el("button", { type: "button", "data-key": "style", disabled: !marked.length, onclick: () => styleDialog(marked) }, T`Change style`),
        el("button", { type: "button", "data-key": "send", disabled: !marked.length, onclick: send }, marked.length ? T`Send ${marked.length} to the line` : T`Send to the line`)),
        l.length ? el("ul", { className: "channels pick" }, l.map((v) => el("li", {}, el("label", {}, el("input", { type: "checkbox", checked: chosen.has(v.id), "data-key": `pick ${v.id}`, onchange: (e) => { if (e.target.checked) chosen.add(v.id); else chosen.delete(v.id); draw(); } }), el("span", {}, el("strong", {}, nameOf(v)), el("span", { className: "hint" }, about(v)))), el("a", { className: "button quiet", href: link(v), ariaLabel: T`Open ${nameOf(v)}` }, T`Open`))))
          : none(T`Videos get here after you approve the script.`));
    },
    creating() {
      const all = of("creating"), active = all.filter((v) => v.active), line = queueLine(), stopped = all.filter((v) => !v.active && !v.queued && !v.waiting), holding = all.filter((v) => v.waiting), list = el("ol", { className: "line" });
      const summary = el("p", { className: "hint" }), times = new Map(), moving = new Map(), resting = now.paused || now.until;
      live = () => {
        // Drawings go one at a time. The renders have a line of their own and don't hold them.
        let drawing = 0, last = 0;
        for (const v of now.videos) if (moving.has(v.id)) { moving.get(v.id)(v); drawing = Math.max(drawing, v.work?.drawing ?? 0); last = Math.max(last, v.work?.next ?? 0); }
        for (const v of queueLine()) {
          const w = v.work ?? { next: 0, drawing: 0 }, end = (v.step === "scenes" ? drawing : 0) + w.next, t = times.get(v.id); drawing += w.drawing; last = Math.max(last, end);
          const look = styleOf(v.style);
          if (t) t.textContent = `${look ? `${look.name} · ` : ""}${now.until || (now.paused && v.step === "scenes") ? T`Waiting for the line to continue` : today(end) ? w.stops ? T`Your approval around ${hour(Date.now() + end * 1000)}` : T`Ready around ${hour(Date.now() + end * 1000)}` : w.stops ? T`Your approval: ${later(end)}` : T`Ready: ${later(end)}`}`;
        }
        const n = line.length + active.length, ahead = last;
        summary.textContent = waitText() || (now.paused ? active.length ? T`Paused. The video being made finishes, and the next ones wait.` : T`Paused. The next ones wait.` : n ? today(ahead) ? T`${videoCount(n)}, until around ${hour(Date.now() + ahead * 1000)}` : T`${videoCount(n)}, until about this date: ${later(ahead)}` : T`The line is free.`);
      };
      list.append(...line.map((v, i) => {
        const time = el("p", { className: "hint" }), grip = icon(`grip ${v.id}`, "grip", T`Drag ${nameOf(v)}. With the keyboard, use the up and down arrows.`), first = T`Make first`; grip.classList.add("grip"); times.set(v.id, time);
        const row = el("li", {}, grip, el("span", { className: "spot" }, String(i + 1)), el("div", {}, title(v), time), el("div", { className: "moves" },
          i > 0 && el("button", { type: "button", className: "quiet first", "data-key": `first ${v.id}`, ariaLabel: `${first}: ${nameOf(v)}`, onclick: () => move(v, 0, T`${nameOf(v)} is next.`, `down ${v.id}`) }, first),
          icon(`up ${v.id}`, "up", T`Move up: ${nameOf(v)}`, () => move(v, i - 1, "", `${i === 1 ? "down" : "up"} ${v.id}`), { disabled: !i }),
          icon(`down ${v.id}`, "down", T`Move down: ${nameOf(v)}`, () => move(v, i + 1, "", `${i === line.length - 2 ? "up" : "down"} ${v.id}`), { disabled: i === line.length - 1 }),
          icon(`out ${v.id}`, "out", T`Take out of the line: ${nameOf(v)}`, () => { const was = line.map((x) => x.id); change("remove", { ids: [v.id] }, T`${nameOf(v)} went back to the ready videos.`, async () => { await change("send", { ids: [v.id] }); await change("order", { ids: was }); }); })));
        draggable(row, grip, v, i, list); return row;
      }));
      const box = el("section", { className: "card" }, head(T`Creating the videos`, summary, undrawn().length > 0 && el("button", { type: "button", "data-key": "style", onclick: () => styleDialog(undrawn()) }, T`Change style`), (all.length > 0 || resting) && el("button", { type: "button", "data-key": "pause", onclick: () => change("pause", { paused: !resting }) }, resting ? T`Continue the line` : T`Pause the line`)),
        active.map((v) => {
          const b = bar(T`Progress`), number = el("strong"), text = el("p", { className: "hint" });
          moving.set(v.id, (a) => { if (!a.work) return; b.set(a.work.percent / 100); number.textContent = percent(a.work.percent / 100); text.textContent = [STEPS[a.step], partText(a), leftText(a)].filter(Boolean).join(" · "); });
          return el("div", { className: "now live" }, el("div", { className: "row" }, title(v), el("strong", {}, T`Being made now`)), el("div", { className: "progress-row" }, b.node, number), text);
        }),
        holding.length > 0 && el("ul", { className: "channels" }, holding.map(waiting)), line.length > 0 && list, stopped.length > 0 && el("ul", { className: "channels" }, stopped.map(failed)), !all.length && none(T`No video in line. Choose from the ready videos.`));
      live(); return box;
    },
  };

  /** Kept between draws, so what is being typed there stays. */
  const settings = {}, PARTS = { preparing: ["script", "translation", "voice"], approve: ["approve", "review"], ready: ["ready"], creating: ["scenes", "visibility"] };
  /** The two cards of the first tab change each other: what goes to the free AIs shows up in the steps. */
  function preparingSettings() {
    const steps = () => generalSteps(PARTS.preparing, () => eco.draw()), eco = economyCard(() => { for (const k of TABS.map((t) => t[0])) if (k !== "preparing") delete settings[k]; box.lastChild.replaceWith(steps()); }), box = el("div", { className: "both" }, eco.card, steps());
    return box;
  }
  const redrawQueue = () => draw();
  function draw() {
    if (dragging) return;
    const inside = settings[queueTab]?.contains(document.activeElement) && document.activeElement;
    const focus = !inside && document.activeElement?.dataset?.key, counts = Object.fromEntries(TABS.map(([k]) => [k, of(k).length])); live = () => {};
    const show = (k) => { queueTab = k; history.replaceState(null, "", `#queue/${k}`); address = location.href; draw(); screen.querySelector(`[data-key="tab ${k}"]`).focus(); };
    const tabs = el("div", { className: "tabs", role: "tablist", ariaLabel: T`Stages of the line` }, TABS.map(([k, name], i) => el("button", {
      type: "button", role: "tab", id: `tab-${k}`, "data-key": `tab ${k}`, ariaSelected: String(k === queueTab), "aria-controls": "panel", tabIndex: k === queueTab ? 0 : -1, ariaLabel: `${name}, ${videoCount(counts[k])}`, onclick: () => show(k),
      onkeydown: (e) => { const to = { ArrowRight: (i + 1) % TABS.length, ArrowLeft: (i + TABS.length - 1) % TABS.length, Home: 0, End: TABS.length - 1 }[e.key]; if (to !== undefined) { e.preventDefault(); show(TABS[to][0]); } },
    }, el("span", {}, name), el("b", { className: `count${k === "approve" && counts[k] ? " call" : ""}` }, number(counts[k])))));
    screen.replaceChildren(el("div", { className: "row" }, el("div", {}, el("h1", {}, T`Queue`), el("p", { className: "hint" }, T`Prepare several videos at once and choose the order they are created in.`)), el("div", { className: "top-actions" }, el("button", { type: "button", "data-key": "bring", onclick: () => scriptsDialog() }, T`Bring ready scripts`), el("button", { type: "button", className: "primary", "data-key": "add", onclick: topicsDialog }, T`Add topics`))),
      tabs, el("div", { role: "tabpanel", id: "panel", "aria-labelledby": `tab-${queueTab}` }, panels[queueTab](), settings[queueTab] ??= queueTab === "preparing" ? preparingSettings() : generalSteps(PARTS[queueTab], () => delete settings.preparing)));
    before = signature(); live();
    if (inside) inside.focus({ preventScroll: true });
    if (focus) screen.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus();
  }
  const signature = () => JSON.stringify([now.paused, now.until, now.videos.map((v) => [v.id, v.stage, v.step, v.status, v.active, v.queued, v.place, v.waiting, v.style])]);
  async function refresh() {
    const answer = await api("queue");
    if (v0 !== visit || dragging) return;
    now = answer; updateCount(now.videos);
    if (signature() !== before) draw(); else live();
  }
  const watch = () => repeatLater(4000, () => refresh().catch((e) => notify(e.message)).finally(() => { if (v0 === visit) watch(); }));

  /** Many topics at once. What isn't asked here is the same as in New video. */
  function topicsDialog() {
    const groups = activeOnes().filter((g) => g.channels.length), channels = groups.flatMap((g) => g.channels);
    if (!channels.length) { location.hash = "channels/groups"; return; }
    const r = saved(), topics = el("textarea", { rows: 7, placeholder: T`Why ice floats` }), count = el("p", { className: "hint", role: "status" });
    const channel = el("select", {}, groups.map((g) => el("optgroup", { label: g.name }, g.channels.map((c) => el("option", { value: c.id, selected: c.id === r.channel }, c.name))))), styleSlot = el("div"), current = () => channels.find((c) => c.id === channel.value);
    const kinds = [["code", T`Animation`], ["satellite", T`Satellite and museum`]], scenes = el("select", {}, kinds.map(([value, name]) => el("option", { value, selected: value === r.scenes }, name)));
    const time = el("span"), duration = el("input", { type: "range", min: 15, max: 600, step: 15, value: r.duration ?? 90, oninput: () => { time.textContent = lengthText(duration.value); } }), lengthText = (x) => [Math.floor(x / 60) && `${Math.floor(x / 60)} min`, x % 60 && `${x % 60} s`].filter(Boolean).join(" ");
    const slot = el("div", { className: "two" }); let languages, networks, picked = "";
    const pickStyle = (id) => { picked = id; styleSlot.replaceChildren(videoStyle(current(), id, (v) => { picked = v; })); };
    const useChannel = () => {
      const c = current();
      pickStyle(lastStyle(c, r));
      languages = checkboxes(T`Languages`, languageItems().map((i) => [i.value, i.name]), c.languages); networks = checkboxes(T`Where you'll publish`, platformItems().map((i) => [i.value, i.name]), c.platforms);
      slot.replaceChildren(languages, networks);
    };
    channel.addEventListener("change", useChannel); useChannel(); time.textContent = lengthText(duration.value);
    const lines = () => rows(topics.value);
    openDialog(T`Add topics`, [el("div", {}, field(T`Topics, one per line`, topics), count), el("div", { className: "two" }, field(T`Channel`, channel), field(T`How the scenes are made`, scenes)), styleSlot,
      el("details", {}, el("summary", {}, T`Languages, platforms and length`), slot, el("div", {}, el("label", { className: "label", htmlFor: (duration.id = "topics-duration") }, T`Length:`, " ", time), duration)),
      el("p", { className: "hint" }, `${T`The AIs, the approvals and the voice follow Who does what, on each tab of the queue.`} ${options.flow.ready === "wait" ? T`The videos are only created when you send them to the line.` : T`After the narration, each one goes to the end of the line.`}`)],
    async () => {
      const l = lines(), bad = l.findIndex((x) => x.length < 3 || x.length > 500);
      if (!l.length) refuse(topics, T`Write what the videos are about.`);
      if (l.length > 50) refuse(topics, T`Send up to 50 topics at a time.`);
      if (bad >= 0) refuse(topics, T`Topic ${bad + 1} must have between 3 and 500 characters.`);
      if (!languages.read().length) refuse(languages.boxes[0], T`Choose at least one language.`);
      if (!networks.read().length) refuse(networks.boxes[0], T`Choose at least one platform.`);
      const c = current(), own = c.languages.filter((x) => languages.read().includes(x));
      await api("topics", { topics: l, channel: c.id, duration: Number(duration.value), languages: [...own, ...languages.read().filter((x) => !own.includes(x))], platforms: networks.read(), scenes: scenes.value, ...(picked ? { style: picked } : {}) });
      queueTab = "preparing"; now = await api("queue");
      return l.length === 1 ? T`1 topic is being prepared.` : T`${l.length} topics are being prepared.`;
    }, null, draw);
    const submit = dialog.querySelector("button[type=submit]");
    const tell = () => { const n = lines().length; count.textContent = n === 1 ? T`1 topic` : T`${n} topics`; submit.textContent = n === 1 ? T`Prepare 1 script` : T`Prepare ${n} scripts`; };
    topics.addEventListener("input", tell); tell(); topics.focus();
  }
  /** Files such as rome-01-roads.json are of one subject, which the plan uses to mix them. */
  const subjectOf = (name) => { const s = /^(.+?)[-_ ]+\d+(?!\d)/.exec(name)?.[1].replace(/[-_]+/g, " ").trim() ?? ""; return s && (s[0].toUpperCase() + s.slice(1)).slice(0, 60); };
  /** Scripts written outside the factory. They are checked when the files arrive, and again when the style changes. */
  function scriptsDialog(first) {
    const groups = activeOnes().filter((g) => g.channels.length), channels = groups.flatMap((g) => g.channels);
    if (!channels.length) { location.hash = "channels/groups"; return; }
    const r = saved(), channel = el("select", {}, groups.map((g) => el("optgroup", { label: g.name }, g.channels.map((c) => el("option", { value: c.id, selected: c.id === r.channel }, c.name))))), styleSlot = el("div"), current = () => channels.find((c) => c.id === channel.value);
    const spoken = el("select", {}, languageItems().map((i) => el("option", { value: i.value }, i.name))), slot = el("div"), nets = el("div"), list = el("div", { className: "bringing" }), approved = el("input", { type: "checkbox", role: "switch", checked: true }), approvedHint = el("small");
    // files: { name, script, found, on, open }. "found" is what the factory said about it.
    let files = [], all = false, picked = "", others, networks, asked = 0, reading = false;
    const good = () => files.filter((f) => f.found && !f.found.error), chosenOnes = () => good().filter((f) => f.on);
    const pickStyle = (id) => { picked = id; styleSlot.replaceChildren(videoStyle(current(), id, (v) => { picked = v; check(); })); };
    const useLanguage = () => { others = checkboxes(T`Also translate to`, languageItems().filter((i) => i.value !== spoken.value).map((i) => [i.value, i.name]), current().languages); slot.replaceChildren(others); };
    const useChannel = () => {
      const c = current();
      pickStyle(lastStyle(c, r));
      spoken.value = c.languages[0]; useLanguage(); networks = checkboxes(T`Where you'll publish`, platformItems().map((i) => [i.value, i.name]), c.platforms); nets.replaceChildren(networks);
    };
    const choices = () => ({ channel: channel.value, languages: [spoken.value, ...others.read()], platforms: networks.read(), ...(picked ? { style: picked } : {}) });
    /** Scripts made for a board have only its short texts, so the style must be one with a board. */
    const suitStyle = () => {
      const board = files.some((f) => f.script?.scenes.every((c) => c?.origin !== "code" || /\*.+\*/.test(c.screen?.t1 ?? ""))), fits = (id) => Boolean(styleOf(id)?.handwritten);
      if (board && !fits(picked || current().style)) pickStyle(options.styles.find((s) => s.handwritten && !s.archived)?.id ?? picked);
    };
    const check = async () => {
      const mine = ++asked, l = files.filter((f) => f.script), problem = dialog.querySelector("form .error"); problem.textContent = "";
      if (!l.length) return draw();
      reading = true; draw();
      try {
        const answers = await api("scripts/check", { ...choices(), scripts: l.map((f) => f.script) });
        if (mine !== asked) return;
        l.forEach((f, i) => { f.found = answers[i]; f.on ??= !answers[i].here; });
      } catch (e) { if (mine === asked) problem.textContent = e.message; } finally { if (mine === asked) { reading = false; draw(); } }
    };
    const take = async (chosenFiles) => {
      const l = [...chosenFiles], problem = dialog.querySelector("form .error"); problem.textContent = "";
      if (!l.length) return;
      if (l.length > 50) { problem.textContent = T`Choose up to 50 files at a time.`; return; }
      l.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      files = await Promise.all(l.map(async (f) => { let script = null; try { const x = JSON.parse(await f.text()); if (Array.isArray(x?.scenes)) script = x; } catch { /* it isn't a script */ } return { name: f.name, script, open: false }; }));
      touched = true; suitStyle(); await check(); dialog.querySelector("h2").focus();
    };
    const input = el("input", { type: "file", accept: ".json,application/json", multiple: true, hidden: true, onchange: () => { take(input.files); } }), pickButton = el("button", { type: "button", className: "primary", onclick: () => input.click() }, T`Choose files`);
    const drop = el("div", { className: "drop" }, iconOf("bring"), el("p", { className: "drag" }, el("strong", {}, T`Drop the files here`)), pickButton, input, el("p", { className: "hint" }, T`Up to 50 at a time, in .json.`));
    const row = (f) => {
      const { title: name, seconds, scenes, sources, here } = f.found;
      return el("li", {}, el("div", { className: "r" }, el("label", {}, el("input", { type: "checkbox", checked: f.on, "data-key": `on ${f.name}`, onchange: (e) => { f.on = e.target.checked; draw(); } }), el("span", {}, el("b", {}, name), el("span", { className: "hint" }, [`${number(seconds)} s`, scenes === 1 ? T`1 scene` : T`${scenes} scenes`, sources === 1 ? T`1 source` : T`${sources} sources`, here && T`Already in the factory`].filter(Boolean).join(" · ")))),
        el("button", { type: "button", className: "quiet", "data-key": `read ${f.name}`, ariaExpanded: String(f.open), ariaLabel: `${f.open ? T`Close` : T`Read`}: ${name}`, onclick: () => { f.open = !f.open; draw(); } }, f.open ? T`Close` : T`Read`)),
      f.open && el("ol", { className: "scenes" }, f.script.scenes.map((c) => el("li", {}, c.line))));
    };
    function draw() {
      const l = good(), out = files.filter((f) => !f.script || f.found?.error), n = chosenOnes().length, here = dialog.contains(document.activeElement) && document.activeElement.dataset?.key, y = dialog.scrollTop, short = !all && l.length > 6;
      drop.hidden = files.length > 0; asIs.hidden = files.length > 0; where.hidden = !files.length; submit.hidden = !files.length; submit.disabled = !n || reading;
      submit.textContent = n === 1 ? T`Bring 1 script` : n ? T`Bring ${n} scripts` : T`Bring scripts`;
      approvedHint.textContent = approved.checked ? T`They go straight to the narration.` : T`Each one waits for you in To approve.`;
      list.replaceChildren(...[
        files.length > 0 && el("div", { className: "row" }, el("h3", { role: "status" }, reading && !l.length ? T`Reading the files…` : T`${n} of ${l.length} scripts marked`), l.length > 1 && el("button", { type: "button", className: "quiet", "data-key": "mark", onclick: () => { const on = n < l.length; l.forEach((f) => { f.on = on; }); draw(); } }, n < l.length ? T`Mark all` : T`Unmark all`)),
        l.length > 0 && el("ul", { className: "brought" }, (short ? l.slice(0, 5) : l).map(row)),
        short && el("div", {}, el("button", { type: "button", onclick: () => { all = true; draw(); list.querySelectorAll(".brought input")[5].focus(); } }, T`Show ${l.length - 5} more`)),
        out.length > 0 && el("div", { className: "left-out" }, el("b", {}, out.length === 1 ? T`1 file stayed out` : T`${out.length} files stayed out`), el("ul", {}, out.map((f) => el("li", {}, f.script ? `${f.name}: ${known(f.found.error)}` : T`${f.name} isn't a script.`)))),
        files.length > 0 && !l.length && !reading && el("div", {}, el("button", { type: "button", onclick: () => { files = []; input.value = ""; touched = false; draw(); pickButton.focus(); } }, T`Choose other files`)),
      ].filter(Boolean));
      dialog.scrollTop = y; if (here) list.querySelector(`[data-key="${CSS.escape(here)}"]`)?.focus({ preventScroll: true });
    }
    const asIs = el("p", { className: "hint" }, T`The text comes in as it is. No AI rewrites it.`);
    const where = el("div", { className: "bringing" }, field(T`Channel`, channel), styleSlot,
      el("label", { className: "switch" }, el("span", {}, el("b", {}, T`I've read and approved these scripts`), approvedHint), approved),
      el("details", {}, el("summary", {}, T`Languages and platforms`), el("div", { className: "bringing" }, field(T`Language of the scripts`, spoken), el("div", { className: "two" }, slot, nets))),
      el("p", { className: "hint" }, options.flow.ready === "wait" ? T`After the narration, they stop in Ready. No video is drawn until you send it.` : T`After the narration, each one goes to the end of the line.`));
    channel.addEventListener("change", () => { useChannel(); suitStyle(); check(); }); spoken.addEventListener("change", useLanguage); approved.addEventListener("change", draw); useChannel();
    openDialog(T`Bring ready scripts`, [drop, asIs, list, where], async () => {
      const l = chosenOnes();
      if (!networks.read().length) refuse(networks.boxes[0], T`Choose at least one platform.`);
      await api("scripts", { ...choices(), approved: approved.checked, scripts: l.map((f) => f.script), series: l.map((f) => subjectOf(f.name)) });
      queueTab = approved.checked ? "preparing" : "approve"; now = await api("queue");
      return l.length === 1 ? T`1 script came in.` : T`${l.length} scripts came in.`;
    }, null, redrawQueue);
    const submit = dialog.querySelector("button[type=submit]"); dialog.querySelector("h2").tabIndex = -1;
    for (const kind of ["dragover", "dragleave", "drop"]) drop.addEventListener(kind, (e) => { e.preventDefault(); drop.classList.toggle("over", kind === "dragover"); if (kind === "drop") take(e.dataTransfer.files); });
    draw(); if (first) take([first]); else pickButton.focus();
  }
  if (ready) { const { name, script } = ready; ready = null; scriptsDialog(new File([JSON.stringify(script)], name)); }
  if (location.hash === "#queue") { history.replaceState(null, "", `#queue/${queueTab}`); address = location.href; }
  draw(); updateCount(now.videos); watch();
}

/** How far a video is, how long it takes and what it uses. */
function production(v, alive) {
  const ready = v.status === "ready", working = isWorking(v), b = bar(T`Progress`, "big"), number = el("strong", { className: "number" }), left = el("p", { className: "left" }), then = el("p", { className: "hint" });
  const p = v.request, text = [p.providers.script, p.providers.review, ...(["code", "auto", "satellite"].includes(p.scenes) ? [p.providers.scenes] : []), ...(p.languages.length > 1 ? [p.providers.translation] : [])], plan = el("section", { className: "tile" }), money = el("section", { className: "tile" });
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
    money.replaceChildren(el("h2", {}, T`Other AIs`), el("p", { className: "sum" }, dollars(x.spent_usd)), el("p", { className: "hint" }, x.allowed_usd ? T`spent of the ${dollars(x.allowed_usd)} limit` : T`Nothing paid is allowed in this video.`),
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
  return {
    node: ready ? null : el("section", { className: `card body production${v.active ? " live" : ""}` }, el("div", { className: "headline" }, number, el("div", {}, left, then)), b.node,
      working && !v.waiting && el("div", {}, el("p", { className: "hint" }, v.active ? T`You can leave this page. The work continues while the factory is open in the terminal.` : T`It is in line. Choose the order on the Queue screen.`), alive)),
    use: el("details", { className: "card fold" }, el("summary", {}, T`Time and costs`, " ", took > 0 && el("span", { className: "hint" }, T`${span(took)} of work`)), el("div", { className: "tiles" }, plan.childNodes.length > 0 && plan, money)), set };
}

/** The way of a video: one station for each part of the work, with everything about it. "role" is what an AI does there. */
const STATIONS = {
  script: { name: T`Script`, icon: FLOW.script.icon, steps: ["script"], role: "script" },
  translation: { name: T`Translation`, icon: FLOW.translation.icon, steps: ["translation"], role: "translation" },
  voice: { name: T`Narration`, icon: FLOW.voice.icon, steps: ["voice"] },
  scenes: { name: T`Scenes`, icon: FLOW.scenes.icon, steps: ["scenes"], role: "scenes" },
  preview: { name: T`Preview`, icon: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM10 8.500l5 3.500-5 3.500z", steps: ["preview"] },
  review: { name: T`Review`, icon: FLOW.review.icon, steps: ["generate", "score"], role: "review" },
  publish: { name: T`Publish`, icon: FLOW.visibility.icon, steps: ["files"] },
};
const TRIED_AT = { script: "script", line: "script", drawing: "scenes", review: "review" };
const stationOf = (step) => Object.keys(STATIONS).find((k) => STATIONS[k].steps.includes(step));
/** In one word, how a station is. The color never says it alone. */
function stationState(v, k) {
  const states = STATIONS[k].steps.map((s) => v.steps.find((e) => e.step === s).state), here = STATIONS[k].steps.includes(v.step), o = TRIED_AT[v.other?.what] === k ? v.other : null;
  if (o) return { working: { kind: "run", text: T`working` }, ready: { kind: "turn", text: T`compare` }, error: { kind: "stop", text: T`stopped` } }[o.state];
  if (k === "publish" && v.status === "ready" && v.posts.length) return v.posts.some((x) => x.state === "error") ? { kind: "stop", text: T`stopped` } : v.posts.some((x) => x.state === "sending") ? { kind: "run", text: T`working` } : v.posts.every((x) => x.state === "done") ? { kind: "done", text: T`done` } : { kind: "turn", text: T`to post` };
  if (states.includes("error")) return { kind: "stop", text: T`stopped` };
  if (states.every((s) => s === "done")) return { kind: "done", text: T`done` };
  if (states.includes("waiting") || (here && (v.stage === "ready" || v.waiting?.retry === null))) return { kind: "turn", text: T`your turn` };
  if (here && v.waiting) return { kind: "run", text: T`waiting` };
  if (here && v.active) return { kind: "run", text: T`working` };
  if (here) return v.queued ? { kind: "run", text: lower(T`In line`) } : { kind: "stop", text: T`stopped` };
  return { kind: "", text: T`later` };
}
/** The AI being chosen in each video. It survives a redraw, and going out to register another one. */
const picks = new Map();

/** "tab" is a station. Without one, it opens where there is something to do. */
async function videoScreen(id, tab) {
  const v0 = visit, route = `videos/${encodeURIComponent(id)}`, v = await api(route);
  const { file, did } = judged(v);
  const read = async (...p) => { const r = await fetch(file(...p)); if (!r.ok) throw new Error(T`A file from this video wasn't found.`); return r; };
  const script = did("script") ? await (await read(`script.${v.request.languages[0]}.json`)).json() : null;
  const ready = v.status === "ready", p = v.request, home = `#video/${encodeURIComponent(id)}`;
  const texts = ready ? await Promise.all(p.platforms.flatMap((d) => p.languages.map(async (i) => ({ d, i, title: await (await read("publish", d, i, "title.txt")).text(), description: await (await read("publish", d, i, "description.txt")).text(), notices: rows(await (await read("publish", d, i, "before-publishing.txt")).text()) })))) : [];
  if (v0 !== visit) return;
  const keys = Object.keys(STATIONS).filter((k) => k !== "translation" || p.languages.length > 1), current = v.step ? stationOf(v.step) : "publish";
  let now = keys.includes(tab) ? tab : tab === "film" ? (did("generate") ? "review" : did("preview") ? "preview" : current) : TRIED_AT[v.other?.what] ?? current, editor = null, pictures = null;
  const over = (k) => STATIONS[k].steps.every(did), here = (k) => k === current && !ready, blocked = (k) => here(k) && (v.status === "error" || Boolean(v.waiting));

  const error = el("p", { className: "error", role: "alert" }), alive = el("p", { className: "hint" }, known(v.progress)), made = production(v, alive);
  /** Reads the video again. Without a station, goes to where there is something to do. */
  const reopen = async (k) => { if (v0 !== visit) return; history.replaceState(null, "", k ? `${home}/${k}` : home); address = location.href; await videoScreen(id, k); };
  let redrawPosts = () => {};
  const button = (text, action, notice, cssClass = "", to = undefined) => { const b = el("button", { type: "button", className: cssClass, onclick: () => busy(b, error, async () => { await action(); await reopen(to); if (v0 !== visit) return; notify(notice); screen.querySelector("[role=tab][aria-selected=true]")?.focus(); }) }, text); return b; };
  const { films, score: scoreView, change, next } = judged(v, script);
  const goTo = (k, text) => el("button", { type: "button", onclick: () => select(k, true) }, text);
  function changeForm() { const c = change(); c.node.append(el("div", {}, button(T`Ask for a change`, c.send, T`Change requested.`))); return el("details", {}, el("summary", {}, T`Ask for a change`), c.node); }

  // ----- The line -----
  const lastReview = () => v.scores.filter((x) => x.author !== "person").at(-1);
  /** Who did it, or who will. Most of the scenes decide who drew them. */
  function doneBy(k) {
    if (k === "script") return v.authors.script ?? p.providers.script;
    if (k === "review") return (over(k) && lastReview()?.author) || p.providers.review;
    if (k !== "scenes" || !over(k)) return p.providers[STATIONS[k].role];
    const count = new Map(); for (const c of v.scenes) if (c.drawn) count.set(c.ai, (count.get(c.ai) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? p.providers.scenes;
  }
  const voiceIn = (l) => v.flow.voices[l] ?? options.languages[l].voice;
  function whoAt(k) {
    if (STATIONS[k].role) return [face(doneBy(k)), el("span", {}, faceOf(doneBy(k)).name)];
    const names = k === "voice" ? p.languages.map((l) => voiceName(voiceIn(l))) : k === "publish" ? p.platforms.map((d) => options.platforms[d].name) : [T`This computer`];
    return [el("span", {}, `${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ""}`)];
  }
  const track = el("div", { className: "track", role: "tablist", ariaLabel: T`Parts of the video`, onkeydown: (e) => {
    const i = keys.indexOf(now), to = { ArrowRight: (i + 1) % keys.length, ArrowLeft: (i + keys.length - 1) % keys.length, Home: 0, End: keys.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); select(keys[to], true); }
  } });
  track.style.setProperty("--n", keys.length);
  function drawTrack() {
    const held = track.contains(document.activeElement);
    track.replaceChildren(...keys.map((k) => { const s = stationState(v, k); return el("div", { className: `stop-at ${s.kind}`, role: "presentation" }, el("button", { type: "button", role: "tab", id: `tab-${k}`, "aria-selected": String(k === now), "aria-controls": "station", tabIndex: k === now ? 0 : -1, onclick: () => select(k, true) },
      el("span", { className: "ball" }, s.kind === "done" ? iconOf("check") : s.kind === "stop" ? drawIcon("M12 6v7M12 17.500h.010") : drawIcon(STATIONS[k].icon)), el("b", {}, STATIONS[k].name), el("span", { className: "how" }, s.text), el("span", { className: "by" }, whoAt(k)))); }));
    if (held) track.querySelector("[aria-selected=true]").focus();
  }
  const station = el("section", { className: "card station", id: "station", role: "tabpanel" });
  function select(k, focus) {
    now = k; history.replaceState(null, "", `${home}/${k}`); address = location.href; error.textContent = "";
    drawTrack(); drawStation(); if (focus) track.querySelector("[aria-selected=true]").focus();
  }
  function drawStation() {
    station.setAttribute("aria-labelledby", `tab-${now}`); editor = null;
    station.replaceChildren(...PANELS[now]().filter(Boolean));
  }

  // ----- Changing the AI -----
  const pick = () => (picks.get(id)?.k === now ? picks.get(id) : null);
  const nowBy = (k, scene) => (scene ? v.scenes.find((c) => c.id === scene)?.ai : doneBy(k));
  function openPick(k, scene = null, reason = "") {
    const by = nowBy(k, scene), able = options.ais.filter((a) => !unableTo(a, STATIONS[k].role));
    picks.set(id, { k, scene, reason, ai: (able.find((a) => a.provider !== by) ?? able[0] ?? options.ais[0]).id }); drawStation(); showChoice();
  }
  /** While the person chooses, that is the only button to stand out. */
  const choosingHere = () => Boolean(pick()) || TRIED_AT[v.other?.what] === now;
  const showChoice = () => { const h = station.querySelector(".try"); h?.scrollIntoView({ block: "nearest" }); h?.querySelector("h3[tabindex]")?.focus({ preventScroll: true }); };
  const closePick = () => { const { k, scene } = picks.get(id) ?? {}; picks.delete(id); drawStation(); station.querySelector(`[data-key="${CSS.escape(`try ${scene ?? k ?? ""}`)}"]`)?.focus(); };
  const tryButton = (k, text, { scene = null, label, cssClass = "" } = {}) => el("button", { type: "button", className: cssClass, ariaLabel: label, "data-key": `try ${scene ?? k}`, ariaExpanded: String(Boolean(pick() && pick().scene === scene)), disabled: Boolean(v.other) || v.discarded, onclick: () => (pick()?.scene === scene ? closePick() : openPick(k, scene)) }, text);
  /** Which AI, which model and what to change. It says what happens to what is already there. */
  function chooser() {
    const f = pick(), { k, scene } = f, { role } = STATIONS[k], by = nowBy(k, scene), way = !over(k) ? (blocked(k) ? "pass" : "swap") : k === "translation" ? "again" : "try", n = v.scenes.findIndex((c) => c.id === scene) + 1, all = v.scenes.filter((c) => c.drawn).length;
    const problem = el("p", { className: "error", role: "alert" }), focus = (s) => { drawStation(); station.querySelector(`.try ${s}`)?.focus(); }, set = (ai) => { f.ai = ai; };
    const title = way === "swap" ? T`Which AI will do it?` : way === "pass" ? T`Which AI goes on from here?` : k === "translation" ? T`Which AI translates it again?` : k === "review" ? T`Which AI reviews it again?` : scene ? T`Which AI redoes scene ${n}?` : T`Which AI redoes all the scenes?`;
    const about = way === "swap" ? T`Only for this video.` : way === "pass" ? T`What is ready stays.` : way === "again" ? T`The new translation takes the place of this one, and what comes after is made again.` : k === "scenes" && !scene ? T`Takes about ${ahead(Math.ceil(all / 3) * 200)}. The current version stays.` : k === "scenes" ? T`Takes a few minutes. The current version stays.` : T`Takes about ${ahead(60)}. The current version stays.`;
    const reason = el("textarea", { rows: 2, maxLength: 4000, value: f.reason, placeholder: k === "scenes" ? T`Make the number bigger and keep it on screen longer` : k === "review" ? T`Look closely at the opening` : T`Keep the sentences shorter`, oninput: () => { f.reason = reason.value; } });
    const go = el("button", { type: "button", className: "primary", onclick: () => busy(go, problem, async () => {
      if (way === "try") { await api(`${route}/try`, { what: k === "scenes" ? "drawing" : "review", scene, ai: f.ai, reason: f.reason }); picks.delete(id); v.other = (await api(route)).other; if (v0 !== visit) return; drawTrack(); drawStation(); repeatLater(2000, refresh); return; }
      if (way === "swap") await api(`${route}/setup`, { ais: { [role]: f.ai } }); else if (way === "pass") await api(`${route}/pass`, { ai: f.ai }); else await api(`${route}/again`, { step: k, ai: f.ai, reason: f.reason });
      picks.delete(id); await reopen(k); notify(way === "swap" ? T`AI changed, only for this video.` : T`Resuming from where it stopped.`);
    }) }, way === "swap" ? T`Use this AI` : way === "pass" ? T`Go on with this AI` : way === "again" ? T`Translate again` : T`Make another version`);
    return el("div", { className: "choosing" }, el("div", { className: "try" }, el("h3", { tabIndex: -1 }, title),
      aiCards(T`AI`, f.ai, (ai) => { set(ai); focus(`input[value="${CSS.escape(ai)}"]`); }, { role, hint: (a) => (a.provider === by && way !== "swap" ? T`Made the current version` : aiHint(a)), here: set }), modelCards(f.ai, (ai) => { set(ai); focus(`.model input[value="${CSS.escape(ai)}"]`); }),
      (way === "try" || way === "again") && field(T`What to change`, reason, T`Optional.`), problem, el("div", { className: "foot" }, el("p", { className: "hint left-side" }, about), el("button", { type: "button", onclick: closePick }, T`Cancel`), go)));
  }
  /** The other version of this station, or the choice of who makes it. */
  function choosing(k) {
    const o = TRIED_AT[v.other?.what] === k ? v.other : null;
    if (!o) return pick() && chooser();
    const drawing = o.what === "drawing", old = lastReview();
    return el("div", { className: "choosing" }, versionsBox(o, {
      old: drawing ? nowBy(k, o.scene) : old?.author ?? p.providers.review, drawn: drawing, waiting: drawing ? T`A drawing takes a few minutes. The current one stays, and you can leave this page.` : T`The current one stays, and you can leave this page.`,
      drop: async () => { await api(`${route}/drop-try`, {}); v.other = null; drawTrack(); }, closed: () => { drawStation(); station.querySelector(`[data-key="${CSS.escape(`try ${o.scene ?? k}`)}"]`)?.focus(); }, retry: (reason) => openPick(k, o.scene, reason),
      show: (fresh) => (drawing ? o.pictures.map((c) => el("img", { src: `${file("try", `${c}-${fresh ? "new" : "old"}.jpg`)}?v=${o.key}`, alt: fresh ? T`New drawing` : T`Current drawing` })) : reviewText(fresh ? o.review : old)),
      use: async () => {
        if (drawing) { await api(`${route}/script`, { script, drawings: o.pictures }); await reopen(k); notify(T`Saved. Only what changed is being made again.`); }
        else { await api(`${route}/keep-review`, {}); await reopen(k); notify(T`Saved.`); }
      },
    }));
  }
  const reviewText = (r) => r && [el("p", { className: "score" }, el("strong", {}, r.score.toLocaleString(FORMATS)), " ", T`out of 100`), r.comment && el("ul", { className: "sources" }, rows(r.comment).map((x) => el("li", {}, x)))];

  // ----- The parts of a station -----
  const foot = (hint, ...buttons) => el("div", { className: "footer fixed" }, el("p", { className: "hint" }, hint), error, el("div", { className: "options" }, buttons));
  const part = (...x) => el("div", { className: "part-of" }, ...x);
  /** Who did it and the way to change that. */
  function head(k, text, { by = doneBy(k), action } = {}) {
    const { name } = faceOf(by), busyHere = here(k) && v.active;
    return el("div", { className: "by-whom" }, face(by), el("div", {}, el("b", {}, over(k) ? T`Made by ${name}` : busyHere ? T`${name} is working on it` : T`Who will do it: ${name}`), el("p", { className: "hint" }, text)),
      action !== undefined ? action : busyHere || (blocked(k) && !v.waiting) ? null : tryButton(k, !over(k) ? T`Change the AI` : k === "scenes" ? T`Redo all with another AI` : T`Try another AI`));
  }
  const usual = () => { const { chosen: _, ...f } = options.flow, group = options.groups.find((g) => g.channels.some((c) => c.id === p.channel)); return { usual: { ...structuredClone(f), style: f.style || group?.channels.find((c) => c.id === p.channel)?.style || "" }, always: group?.alwaysApprove ?? [] }; };
  const choices = (list, more = {}) => stepsCard({ bare: true, video: true, keys: list, languages: p.languages, fixedStyle: over("script"), flow: structuredClone(v.flow), send: async (x) => { await api(`${route}/setup`, x); v.flow = (await api(route)).flow; drawTrack(); }, ...usual(), ...more });
  const settings = (list) => list.length > 0 && !v.discarded && el("details", { className: "part-of" }, el("summary", {}, T`Settings of this step`), choices(list));
  /** Why it stopped, and who can go on. What is ready never gets lost. */
  function stopped(k) {
    if (!here(k) || v.discarded) return null;
    if (v.waiting) return part(waitingBox(v, async (go) => { await go(); await reopen(); }));
    if (isWorking(v) || v.status === "waiting" || v.stage === "ready") return null;
    const { role } = STATIONS[k], failed = v.status === "error", detail = v.steps.find((e) => e.step === v.step).detail ?? "", noBudget = failed && /in the limit/.test(detail), text = known(detail.replace(/ Raise it with: .*/, ""));
    const ceiling = el("input", { type: "number", min: 0, max: 1000, step: 1, value: Math.max(1, p.limit_usd) }), resume = (cssClass, name = T`Try again`) => button(name, async () => { if (noBudget) await api(`${route}/limit`, { usd: Number(ceiling.value.replace(",", ".")) }); await api(`${route}/resume`, {}); }, T`Resuming from where it stopped.`, cssClass);
    const { name } = faceOf(p.providers[role] ?? ""), left = v.scenes.filter((c) => c.drawn && !c.ready).length, some = k === "scenes" && left > 0 && left < v.scenes.length, then = role && !noBudget && v.then && aiById(v.then)?.provider !== p.providers[role] ? aiById(v.then) : null;
    return el("div", { className: "part-of stopped", role: "alert" }, el("div", {}, el("h2", {}, !failed ? T`Stopped` : !role ? T`Stopped at ${lower(STEPS[v.step])}` : some && left === 1 ? T`${name} couldn't draw 1 of the ${v.scenes.length} scenes` : some ? T`${name} couldn't draw ${left} of the ${v.scenes.length} scenes` : T`${name} couldn't finish this step`), some && failed && el("p", {}, T`The scenes that are ready stay.`), el("p", { className: failed ? "hint" : "" }, failed ? text : T`This video stopped halfway. What was already done is saved.`)),
      noBudget && field(T`New spending limit, in dollars`, ceiling, T`This is the total for this video, including what was already spent.`), error,
      el("div", { className: "foot" }, /AIs screen/.test(detail) && (noBudget || !role) && el("a", { className: "button quiet", href: "#ais/list" }, T`Open AIs`), failed && role && !noBudget && tryButton(k, T`Choose another AI`), !failed ? resume("primary", T`Resume`) : noBudget ? resume("primary", T`Change the limit and resume`) : then ? [resume(""), button(some ? T`Hand the ${left} left to ${aiName(then)}` : T`Hand it to ${aiName(then)}`, () => api(`${route}/pass`, { ai: then.id }), T`Resuming from where it stopped.`, "primary")] : resume("primary")));
  }
  const soon = (text) => part(el("p", {}, text));

  /** The scenes to look at, each with who drew it. */
  function sceneList() {
    const s = stationState(v, "scenes").kind, tall = options.platforms[p.platforms[0]].format === "9:16", shown = over("preview") || (here("scenes") && v.status === "error");
    const list = el("ul", { className: `shots${tall && shown ? " tall" : ""}${shown ? "" : " unseen"}` }, v.scenes.map((c, i) => {
      const lost = !c.ready && s === "stop" && !v.other, chosen = (pick()?.scene ?? v.other?.scene) === c.id;
      return el("li", { className: chosen ? "on" : "" }, el("div", { className: `shot${lost ? " lost" : ""}`, "data-scene": c.id }, el("span", {}, lost ? T`Not ready` : c.ready ? T`Ready` : T`Not drawn yet`)), el("p", {}, `${i + 1}. ${/^.+?[.?!…。？！](?=\s|$|[^\s.?!…])/u.exec(c.line)?.[0] ?? c.line}`),
        el("div", { className: "shot-foot" }, el("span", { className: "by" }, c.drawn ? [face(c.ai), el("span", {}, faceOf(c.ai).name)] : el("span", {}, T`Without AI`)), c.drawn && over("scenes") && tryButton("scenes", T`Another AI`, { scene: c.id, label: T`Try scene ${i + 1} with another AI`, cssClass: "link" })));
    }));
    const fill = () => { for (const box of list.querySelectorAll("[data-scene]")) { const name = pictures[box.dataset.scene]; if (name) box.replaceChildren(el("img", { src: file("pictures", name), alt: "", loading: "lazy" })); } };
    if (pictures) fill(); else if (shown) api(`${route}/pictures`).then((x) => { if (v0 !== visit) return; pictures = x; fill(); }, () => {});
    return list;
  }

  /** With one platform there is nothing to gather: its own button is enough. */
  const several = () => !v.discarded && v.posts.length > 1;
  function everywhere() {
    if (!several()) return null;
    const problem = el("p", { className: "error", role: "alert" }), go = el("button", { type: "button", className: "primary", onclick: () => busy(go, problem, async () => { await box.send(); await reopen("publish"); notify(T`Publishing started.`); }) }), box = publishBox(v, go);
    redrawPosts = box.draw;
    return el("section", { className: "part-of everywhere", "aria-label": T`Publish on every platform` }, el("div", {}, el("h2", { className: "part" }, T`Publish on every platform`), el("p", { className: "hint" }, T`Unmark the ones you don't want now.`)), box.parts, el("div", { className: "row" }, box.said, go), problem);
  }
  /** Publishing one version. Without a connected account, says where to connect. */
  function postView(x) {
    const name = options.platforms[x.platform].name, version = `${name}, ${languageName(x.language)}`;
    if (x.state === "sending") return el("p", { className: "post" }, el("span", { className: "badge" }, T`Publishing now`), " ", alive);
    const watch = x.url && el("a", { href: x.url, target: "_blank", rel: "noreferrer", ariaLabel: T`Watch ${version}` }, T`Watch on ${name}`);
    const send = (body, text, cssClass) => { const problem = el("p", { className: "error", role: "alert" }), b = el("button", { type: "button", className: cssClass, ariaLabel: `${text}: ${version}`, onclick: () => busy(b, problem, async () => { await api(`${route}/publish`, { platform: x.platform, language: x.language, ...body() }); await reopen("publish"); notify(T`Publishing on ${name}.`); }) }, text); return [b, problem]; };
    const form = (again) => {
      const who = el("select", {}, Object.entries(VISIBILITY).map(([k, t]) => el("option", { value: k, selected: k === "public" }, t))), ai = el("input", { type: "checkbox", checked: x.looksReal });
      return el("details", {}, el("summary", { ariaLabel: `${again ? T`Publish again` : T`Publish`}: ${version}` }, again ? T`Publish again` : T`Publish on ${name}`), el("div", { className: "fields" }, el("p", { className: "hint" }, [T`Goes to ${x.account}.`, x.onlyPublic && T`It opens to everyone right away.`, again && T`This creates a second video; the first one stays there.`].filter(Boolean).join(" ")), !x.onlyPublic && field(T`Who can watch`, who), el("label", { className: "check" }, ai, T`Tell viewers it has AI scenes that look real`), el("div", {}, send(() => ({ visibility: who.value, ai: ai.checked, again }), T`Publish now`, several() ? "" : "primary"))));
    };
    const later = x.at && Date.parse(x.at) > Date.now();
    if (x.state === "done") return el("div", { className: "post" }, el("p", {}, el("span", { className: "badge good" }, later ? T`Opens to everyone: ${lower(dayText(x.at))}` : T`Published: ${lower(SHORT[x.visibility] ?? x.visibility)}`), " ", watch), later && el("p", { className: "hint" }, T`To change the date, use Today.`), x.detail && el("p", { className: "hint" }, known(x.detail)), x.account && x.configured && form(true));
    const setup = (text) => el("p", { className: "post" }, el("a", { href: `#accounts/${encodeURIComponent(p.channel)}` }, text));
    const problem = x.state === "error" && el("p", { className: "error", role: "alert" }, known(x.detail));
    if (!x.account) return el("div", { className: "post" }, problem, setup(T`Connect ${options.platforms[options.platforms[x.platform].account ?? x.platform].name} to publish from here`));
    if (!x.configured) return setup(T`Finish the account settings to publish from here`);
    return el("div", { className: "post" }, watch, problem, x.started ? el("div", {}, send(() => ({}), T`Try again`, "primary")) : form(false));
  }
  function filesView() {
    const copy = (caption, text) => { const b = el("button", { type: "button", onclick: async () => { try { await navigator.clipboard.writeText(text); notify(T`Copied: ${lower(caption)}.`); } catch { notify(T`Couldn't copy. Download the text file.`); } } }, T`Copy ${lower(caption)}`); return b; }, unfit = el("p", { className: "error", role: "alert" });
    return el("div", { className: "part-of flat" }, el("h2", { className: "part" }, T`Files to publish`), el("ul", { className: "channels" }, texts.map((t) => { const posts = v.posts.filter((x) => x.platform === t.d && x.language === t.i), byHand = !posts.some((x) => x.configured || x.state === "done"), name = `${id}-${t.d}-${t.i}`; return el("li", {}, el("div", {}, el("h3", {}, `${options.platforms[t.d].name}, ${languageName(t.i)}`), el("p", {}, t.title), byHand && t.notices.map((x) => el("p", { className: "hint" }, known(x))), posts.map(postView)), el("div", { className: "options" }, el("a", { className: "button", href: file("publish", t.d, t.i, "video.mp4"), download: `${name}.mp4` }, T`Download video`), el("a", { className: "button", href: file("publish", t.d, t.i, "captions.srt"), download: `${name}.srt` }, T`Download captions`), copy(T`Title`, t.title), copy(T`Description text`, t.description))); })),
      v.fits.length > 0 && el("div", { className: "fits" }, el("p", {}, T`The same video also works on:`), el("div", { className: "options" }, v.fits.map((d) => { const n = options.platforms[d].name, b = el("button", { type: "button", ariaLabel: T`Prepare the files for ${n}`, onclick: () => busy(b, unfit, async () => { await api(`${route}/platforms`, { platform: d }); await reopen("publish"); notify(T`The files for ${n} are ready.`); }) }, n); return b; })), unfit));
  }
  function ownScore() {
    const score = el("input", { type: "range", id: "score", min: 0, max: 100, step: 5, value: v.scores.filter((x) => x.author === "person").at(-1)?.score ?? 70, oninput: () => { value.textContent = score.value; } }), value = el("span", {}, score.value), comment = el("input", { type: "text", maxLength: 4000, placeholder: T`The start was gripping, the ending ran long` });
    return el("details", { className: "part-of" }, el("summary", {}, T`Give your score`), el("div", { className: "choices" }, el("div", {}, el("label", { className: "label", htmlFor: "score" }, T`Your score:`, " ", value), score), field(T`Comment`, comment, T`Optional. The score helps the factory learn what works on this channel.`), el("div", {}, button(T`Save score`, () => api(`${route}/score`, { score: Number(score.value), comment: comment.value }), T`Score saved.`, "", "review"))));
  }

  // ----- The stations -----
  const PANELS = {
    script() {
      if (!script) return [head("script", T`Researches the topic and writes every line`), choosing("script"), stopped("script"), !blocked("script") && soon(T`The script shows up here as soon as it is written.`), settings(["script", "gate script"])];
      const mine = v.step === "script" && v.status === "waiting" && !v.discarded, pre = v.forecast;
      editor = scriptEditor(v, script, {
        did, again: () => reopen(), watch: () => { drawTrack(); repeatLater(2000, refresh); }, after: next(),
        head: (by, action) => head("script", T`Scenes: ${script.scenes.length} · Sources: ${script.sources.length}`, { by, action }),
        approve: mine ? async () => { await api(`${route}/approve`, { step: "script" }); await reopen(); if (v0 !== visit) return; notify(T`Approved.`); track.querySelector("[aria-selected=true]")?.focus(); } : null,
      });
      return [editor, mine && pre?.paidCount > 0 && soon([T`Paid scenes to generate: ${pre.paidCount}, about ${dollars(pre.usd)}.`, pre.unknown > 0 && T`Scenes with no price known in advance: ${pre.unknown}.`, T`Your spending limit is ${dollars(p.limit_usd)}.`].filter(Boolean).join(" ")), mine && part(changeForm(), error)];
    },
    translation: () => [head("translation", listOf(p.languages.slice(1).map(languageName))), choosing("translation"), stopped("translation"), !over("translation") && !blocked("translation") && soon(T`The other languages are written after the script is approved.`), !over("translation") && settings(["translation"])],
    voice() {
      const players = did("voice") && p.languages.map((l) => el("figure", { className: "listen" }, el("figcaption", {}, p.languages.length > 1 ? T`Listen in ${languageName(l)}` : T`Listen to the narration`), el("audio", { controls: true, preload: "none", src: `${file("voice", l, "full.wav")}?v=${encodeURIComponent(v.steps.find((e) => e.step === "voice").changed)}` })));
      if (!players) return [stopped("voice"), part(el("p", { className: "hint" }, T`Recorded on this computer after the script is approved, without using AI from your plan.`), choices(["voice"]))];
      // Already recorded: the choices only count when the person asks for it again.
      const wish = { voices: {} }, bar = el("div", { className: "choices", hidden: true }, el("p", { className: "hint" }, T`The narration is recorded again. The time of each line changes, so the scenes are drawn again too.`), button(T`Record again`, () => api(`${route}/again`, { step: "voice", ...wish }), T`Recording the narration again.`, "primary", "voice"), error);
      bar.querySelector("button").style.justifySelf = "start";
      return [stopped("voice"), part(...players, !v.discarded && choices(["voice"], { saved: false, send: async (x) => { Object.assign(wish, x, { voices: { ...wish.voices, ...x.voices } }); bar.hidden = false; } }), bar)];
    },
    scenes() {
      const send = here("scenes") && v.stage === "ready" && !v.discarded, style = styleOf(p.style)?.name;
      return [stopped("scenes"), !(blocked("scenes") && !v.waiting) && head("scenes", over("scenes") || script ? (style ? T`${v.scenes.length} scenes, in the ${style} style` : T`${v.scenes.length} scenes`) : T`Draws and animates each scene`), choosing("scenes"),
        v.scenes.length > 0 ? part(sceneList()) : soon(T`The scenes show up here after the script.`), !over("scenes") && settings(["scenes", ...(send || (here("scenes") && !blocked("scenes")) ? [] : ["ready"])]),
        send && !choosingHere() && foot(T`Script approved and narration recorded. Nothing is drawn until you send it.`, button(T`Send to the line`, () => api("queue/send", { ids: [v.id] }), T`1 video went to the end of the line.`, "primary"))];
    },
    preview() {
      if (!over("preview")) return [stopped("preview"), soon(T`The preview shows up here when the scenes are ready. It is put together on this computer, without AI.`), settings(["gate preview"])];
      const mine = v.step === "preview" && v.status === "waiting" && !v.discarded;
      return [part(films("preview"), el("p", { className: "hint" }, T`Put together on this computer, without AI. If a scene isn't good, change only that one on the Scenes station.`), mine && changeForm()), mine && foot(next(), goTo("scenes", T`See the scenes`), button(T`Approve preview`, () => api(`${route}/approve`, { step: "preview" }), T`Approved.`, "primary"))];
    },
    review() {
      const mine = v.step === "score" && v.status === "waiting" && !v.discarded;
      return [head("review", T`Watches the final video, gives a score and says what to improve`), choosing("review"), stopped("review"),
        did("generate") ? part(films("final"), over("review") && scoreView(), over("review") && !v.discarded && changeForm(), !mine && error) : !blocked("review") && soon(T`The final video and its score show up here after the preview is approved.`),
        ready && !v.discarded && ownScore(), !over("review") && settings(["review", "gate publishing"]), mine && !choosingHere() && foot(next(), goTo("scenes", T`Fix a scene`), button(T`Approve video`, () => api(`${route}/approve`, { step: "score" }), T`Approved.`, "primary"))];
    },
    publish: () => (ready ? [part(films("final")), everywhere(), filesView()] : [stopped("publish"), part(choices(["visibility"])), soon(T`After you approve the final video, the files and texts for each platform show up here.`)]),
  };

  const putAway = (on) => async () => { if (on) return discardVideo({ id, title: script?.title ?? p.topic }, async () => { if (v0 !== visit) return; await videoScreen(id, tab); screen.scrollIntoView({ block: "start" }); }); await api(`${route}/discard`, { on }); };
  const wrong = el("p", { className: "error", role: "alert" }), drop = el("button", { type: "button", className: "quiet", onclick: () => busy(drop, wrong, putAway(true)) }, T`Discard this video`), away = el("div", {}, drop, wrong);
  drawTrack(); drawStation();
  screen.replaceChildren(...[el("div", {}, el("a", { className: "back", href: "#videos" }, T`Back to videos`), el("div", { className: "row" }, el("h1", {}, script?.title ?? p.topic), badge(v)), el("p", { className: "hint" }, `${v.channel} · ${p.languages.map(languageName).join(", ")} · ${p.platforms.map((d) => options.platforms[d].name).join(", ")}`), script && script.title !== p.topic && el("details", { className: "asked" }, el("summary", {}, T`What you asked for`), el("p", {}, p.topic))),
    v.discarded ? el("section", { className: "card body" }, el("h2", {}, T`Discarded video`), el("p", {}, T`This video is out of the lists. Nothing was erased.`), el("div", {}, button(T`Bring it back`, putAway(false), T`The video is back.`, "primary"))) : made.node,
    el("div", { className: "stations" }, track, station), made.use, !v.discarded && !v.active && away].filter(Boolean));

  // While it works, only the progress changes; the whole page is redrawn when the step changes.
  const signature = (x) => [x.step, x.status, x.active, x.queued, JSON.stringify(x.waiting)].join(), trying = (x) => x.other?.state === "working";
  const refresh = async () => {
    try {
      const n = await api(route);
      if (v0 !== visit) return;
      if (signature(n) !== signature(v)) {
        // Follows the work to the next station, unless the person is choosing something here.
        const follow = now === current && !picks.has(id); if (follow) await reopen(); else await videoScreen(id, now);
        if (n.status === "waiting" || n.status === "ready") notify(n.status === "ready" ? v.status !== "ready" ? T`The video is ready.` : n.posts.some((x) => x.state === "error") ? T`One platform needs your attention.` : T`All done.` : `${ASKS[n.step]}.`); return;
      }
      if (JSON.stringify(n.posts) !== JSON.stringify(v.posts)) { v.posts = n.posts; redrawPosts(); }
      if (trying(v) && !trying(n)) {
        v.other = n.other; v.authors = n.authors; drawTrack();
        if (now === TRIED_AT[n.other?.what]) { if (editor) editor.update(n); else drawStation(); }
        if (n.other?.state === "ready") notify(T`The other version is ready to compare.`);
      } else if (JSON.stringify(n.scenes) !== JSON.stringify(v.scenes)) { v.scenes = n.scenes; if (now === "scenes" && !pick()) station.querySelector(".shots")?.replaceWith(sceneList()); }
      alive.textContent = known(n.progress) ?? ""; made.set(n);
    } catch (e) { if (v0 !== visit) return; alive.textContent = e.message; }
    if (isWorking(v) || trying(v)) repeatLater(3000, refresh);
  };
  if (isWorking(v) || trying(v)) repeatLater(3000, refresh);
  api("videos").then(updateCount, () => {});
}

// ---------- What is judged in a video ----------
/** The films, the score and the change request of a video: the same on its own page and on Today. */
function judged(v, script) {
  const route = `videos/${encodeURIComponent(v.id)}`, file = (...p) => `/api/${route}/files/${p.map(encodeURIComponent).join("/")}`;
  const did = (name) => ["done", "waiting"].includes(v.steps.find((e) => e.step === name).state), formats = [...new Set(v.request.platforms.map((d) => options.platforms[d].format))];
  // The version in the address keeps the browser from showing the old preview after a redo.
  const film = (caption, f, step, ...p) => el("figure", { className: f === "9:16" ? "film tall" : "film" }, el("video", { controls: true, preload: "metadata", playsInline: true, src: `${file(...p)}?v=${encodeURIComponent(v.steps.find((e) => e.step === step).changed)}`, ariaLabel: caption }), el("figcaption", {}, caption));
  const films = (which = "last") => {
    if (which !== "preview" && did("generate")) return el("div", { className: "films" }, v.request.languages.flatMap((i) => formats.map((f) => film(`${languageName(i)}, ${FORMAT[f]}`, f, "generate", "final", `${i}-${f.replace(":", "x")}.mp4`))));
    if (which !== "final" && did("preview")) return el("div", { className: "films" }, formats.map((f) => film(T`Preview, ${FORMAT[f]}`, f, "preview", "preview", `${f.replace(":", "x")}.mp4`)));
    return null;
  };
  const notes = (t) => el("ul", { className: "sources" }, rows(t).map((x) => el("li", {}, x)));
  const score = (short = false) => { const n = v.scores.filter((x) => x.author !== "person").at(-1); if (!n) return null; const c = JSON.parse(n.criteria ?? "{}"); return el("div", {}, el("h3", {}, T`Score from the AI reviewer: ${n.score.toLocaleString(FORMATS)}`), el("p", { className: "hint" }, Object.entries(c).map(([k, x]) => `${CRITERIA[k] ?? k} ${x}`).join(" · ")), n.comment && (short ? el("details", {}, el("summary", {}, T`What the reviewer said`), notes(n.comment)) : notes(n.comment))); };
  /** Says what to change and where. The text is also used for learning. */
  const change = () => {
    const onlyScript = v.step === "script", text = el("textarea", { rows: 3, maxLength: 4000, placeholder: onlyScript ? T`Start with the question and remove the second scene` : T`Make the number bigger and keep it on screen longer` });
    const where = el("select", {}, el("option", { value: "scenes" }, T`All scenes`), script.scenes.map((c, i) => el("option", { value: `scenes:${c.id}` }, T`Scene ${i + 1}: ${c.line.length > 50 ? `${c.line.slice(0, 50)}…` : c.line}`)), el("option", { value: "script" }, T`The script (redoes everything after it)`));
    const old = v.posts.some((x) => x.state === "done" && x.visibility === "private" && x.url);
    return {
      node: el("div", { className: "fields" }, !onlyScript && field(T`Where`, where), field(T`What to change`, text), old && el("p", { className: "hint" }, T`The corrected version is sent to YouTube again. The old one stays there, private, until you delete it.`)), typed: () => text.value.trim(), focus: () => text.focus(),
      async send() {
        if (text.value.trim().length < 3) refuse(text, T`Write what should change.`);
        const [step, scene] = onlyScript ? ["script"] : where.value.split(":");
        await api(`${route}/redo`, { step, scene, correction: text.value.trim() });
      },
    };
  };
  /** What happens after the approval. */
  const next = () => {
    if (v.step === "script") return v.held ? T`Next, the narration is recorded. Then the video waits for you to send it to the line.` : T`Next, the narration and the scenes are made.`;
    if (v.step === "preview") return v.request.languages.length * formats.length > 1 ? T`Next, the final videos are rendered.` : T`Next, the final video is rendered.`;
    const automatic = v.posts.filter((x) => x.auto && x.configured && !x.state);
    return [T`Next, the files for each platform are prepared.`, automatic.length ? T`Then it is published by itself: ${automatic.map((x) => `${options.platforms[x.platform].name}, ${languageName(x.language)}, ${x.planned ? T`on the next free day of the calendar` : lower(SHORT[x.auto])}`).join("; ")}.` : T`Nothing is published by itself.`].join(" ");
  };
  return { route, file, did, formats, films, score, change, next };
}

// ---------- Today ----------
const weekday = (d, style = "short") => new Intl.DateTimeFormat(locale, { weekday: style }).format(new Date(2026, 1, 1 + d));
/** A date the way a person says it. */
function dayText(iso) {
  const d = new Date(iso), days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? T`Today, ${hour(+d)}` : days === 1 ? T`Tomorrow, ${hour(+d)}` : d.toLocaleString(FORMATS, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
/** A phone can hand the file to the app of the platform. */
const canHand = () => { try { return matchMedia("(pointer: coarse)").matches && Boolean(navigator.canShare?.({ files: [new File(["x"], "x.mp4", { type: "video/mp4" })] })); } catch { return false; } };
/** Takes a video out of the way, with a way back. */
async function discardVideo(v, after) {
  const send = (on) => api(`videos/${encodeURIComponent(v.id)}/discard`, { on });
  await send(true); await after();
  notify(T`${nameOf(v)} was discarded. Nothing was erased.`, () => send(false).then(after, (e) => notify(e.message)));
}
const later = new Set();
/** One place for the day: what waits for a decision, what is being made and what goes out. */
async function todayScreen() {
  const v0 = visit;
  let [now, plan] = await Promise.all([api("queue"), api("agenda")]), before = "", shown = "", live = () => {}, started = false;
  if (v0 !== visit) return;
  const deck = el("div"), making = el("div", { className: "at-work" }), posting = el("div"), ORDER = ["score", "preview", "script"];
  screen.replaceChildren(el("div", {}, el("h1", {}, T`Today`), el("p", { className: "hint" }, new Date().toLocaleDateString(FORMATS, { weekday: "long", day: "numeric", month: "long" }))), deck, making, posting);

  // ----- Decisions, one at a time -----
  /** What was left for later comes after the rest, in the order it was left. */
  const turn = (v) => [...later].indexOf(v.id);
  const waiting = () => now.videos.filter((v) => v.stage === "approve").sort((a, b) => turn(a) - turn(b) || ORDER.indexOf(a.step) - ORDER.indexOf(b.step) || a.created.localeCompare(b.created));
  async function drawDeck(moveFocus = false) {
    const list = waiting(), item = list[0], key = item ? `${item.id} ${item.step}` : "none", count = el("span", { className: "badge waiting" }, list.length === 1 ? T`1 to decide` : T`${list.length} to decide`);
    // What is on screen stays while the person watches or types.
    if (key === shown) { deck.querySelector(".badge")?.replaceWith(count); const l = deck.querySelector('[data-key="later"]'); if (l) l.hidden = list.length < 2; return; }
    shown = key;
    const setup = el("div"); if (!now.videos.length) setupCard(setup);
    if (!item) return deck.replaceChildren(el("section", { className: "card body calm" }, iconOf(now.videos.length ? "check" : "plus"), el("div", {}, el("h2", {}, now.videos.length ? T`Nothing waiting for you` : T`Your first video starts with a topic.`), el("p", { className: "hint" }, T`The next scripts, previews and videos show up here.`)), !now.videos.length && el("a", { className: "button primary", href: "#new" }, T`Create the first video`)), !now.videos.length ? setup : "");
    let v, script;
    try { v = await api(`videos/${encodeURIComponent(item.id)}`); const r = await fetch(judged(v).file(`script.${v.request.languages[0]}.json`)); if (!r.ok) throw new Error(T`A file from this video wasn't found.`); script = await r.json(); }
    catch (e) { shown = ""; if (v0 === visit) deck.replaceChildren(el("section", { className: "card body" }, el("p", { className: "error", role: "alert" }, e.message))); return; }
    if (v0 !== visit || shown !== key) return;
    const parts = judged(v, script), error = el("p", { className: "error", role: "alert" }), change = parts.change(), changing = el("div", { hidden: true }, change.node), heading = el("h2", { tabIndex: -1 }, el("a", { href: `#video/${encodeURIComponent(v.id)}` }, script.title));
    change.node.addEventListener("input", () => { touchedDeck = Boolean(change.typed()); });
    /** Decides and brings the next one. */
    const act = (text, fn, cssClass = "", notice = "") => { const b = el("button", { type: "button", className: cssClass, onclick: () => busy(b, error, async () => { await fn(); touchedDeck = false; if (v0 !== visit) return; shown = ""; await refresh(true); if (notice) notify(notice); }) }, text); return b; };
    const approve = act({ script: T`Approve script`, preview: T`Approve preview`, score: T`Approve video` }[v.step], () => api(`${parts.route}/approve`, { step: v.step }), "primary", T`Approved.`), send = act(T`Send the request`, change.send, "primary", T`Change requested.`);
    const ask = el("button", { type: "button", ariaExpanded: "false", onclick: () => toggle(changing.hidden) }, T`Ask for a change`);
    const toggle = (on) => { changing.hidden = !on; ask.ariaExpanded = String(on); ask.textContent = on ? T`Cancel` : T`Ask for a change`; send.hidden = !on; approve.hidden = on; if (on) change.focus(); else touchedDeck = false; };
    send.hidden = true;
    const wait = el("button", { type: "button", className: "quiet", "data-key": "later", hidden: list.length < 2, onclick: () => { later.delete(v.id); later.add(v.id); touchedDeck = false; shown = ""; drawDeck(true); } }, T`Later`);
    const drop = el("button", { type: "button", className: "quiet", onclick: () => busy(drop, error, () => discardVideo({ id: v.id, title: script.title }, async () => { touchedDeck = false; if (v0 === visit) { shown = ""; await refresh(true); } })) }, T`Discard`);
    const aside = el("div", { className: "aside" }, wait, drop), small = matchMedia("(max-width: 640px)").matches;
    deck.replaceChildren(el("section", { className: "card deck" }, el("div", { className: "body" },
      el("div", {}, el("div", { className: "row" }, heading, count), el("p", { className: "hint" }, `${ASKS[v.step]} · ${v.channel} · ${span(v.request.duration)}`)),
      v.step === "script" ? el("ol", { className: "scenes" }, script.scenes.map((c) => el("li", {}, el("p", {}, c.line), Object.keys(c.screen).length > 0 && el("p", { className: "hint" }, T`On screen: ${Object.values(c.screen).join(" · ")}`)))) : parts.films(),
      v.step === "script" && el("details", {}, el("summary", {}, T`Sources`, " ", el("span", { className: "hint" }, number(script.sources.length))), el("ul", { className: "sources" }, script.sources.map((f) => el("li", {}, `${f.claim}: `, sourceLink(f.url))))),
      v.step === "score" && parts.score(true), changing, error, el("p", { className: "hint" }, parts.next()), small && aside),
    el("div", { className: "footer fixed" }, !small && aside, el("div", { className: "options" }, ask, approve, send))));
    if (moveFocus) { heading.focus({ preventScroll: true }); screen.scrollIntoView({ block: "start" }); }
  }

  // ----- What is being made -----
  function drawMaking() {
    const active = now.videos.filter((v) => v.active), line = now.videos.filter((v) => v.queued && !v.waiting && v.stage), ready = now.videos.filter((v) => v.stage === "ready").sort((a, b) => a.created.localeCompare(b.created)), stopped = now.videos.filter((v) => v.stage && v.status === "error"), rowsOf = new Map();
    const free = !active.some((v) => v.stage === "creating") && !line.some((v) => v.stage === "creating"), resting = now.until ? T`Your Claude plan reached its limit. The work goes on by itself around ${hour(now.until)}.` : now.paused ? T`The line is paused.` : "";
    live = () => { for (const v of now.videos) rowsOf.get(v.id)?.(v); };
    const row = (v) => {
      const b = bar(T`Progress`), percentText = el("strong"), text = el("p", { className: "hint" });
      const set = (x) => { b.set((x.work?.percent ?? 0) / 100); percentText.textContent = percent((x.work?.percent ?? 0) / 100); text.textContent = [STEPS[x.step], partText(x), x.work && leftText(x)].filter(Boolean).join(" · "); };
      set(v); rowsOf.set(v.id, set);
      return el("li", { className: "live" }, el("div", {}, el("h3", {}, el("a", { href: `#video/${encodeURIComponent(v.id)}` }, nameOf(v))), text), el("div", { className: "progress-row" }, b.node, percentText));
    };
    const send = (n, cssClass = "") => { const l = ready.slice(0, n), b = el("button", { type: "button", className: cssClass, onclick: () => busy(b, error, async () => { now = await api("queue/send", { ids: l.map((v) => v.id) }); if (v0 !== visit) return; before = ""; draw(); notify(l.length === 1 ? T`1 video went to the end of the line.` : T`${l.length} videos went to the end of the line.`, () => api("queue/remove", { ids: l.map((v) => v.id) }).then(() => refresh(), (e) => notify(e.message))); }) }, n === 1 ? T`Create the next one` : T`Create the next ${n}`); return b; }, error = el("p", { className: "error", role: "alert" });
    const more = ready.length && free ? el("div", { className: "footer" }, el("p", { className: "hint" }, T`${videoCount(ready.length)} ready to create. About ${span(Math.max(60, ready[0].work?.next ?? 0))} of work each.`), el("div", { className: "options" }, el("a", { className: "button quiet", href: "#queue/ready" }, T`Choose`), send(1), ready.length > 2 && send(Math.min(5, ready.length))), error) : null;
    making.replaceChildren(...(active.length || line.length || more || stopped.length ? [el("section", { className: "card" }, el("div", { className: "row part-row" }, el("div", {}, el("h2", {}, T`Being made`), el("p", { className: "hint" }, resting || (line.length ? line.length === 1 ? T`1 more in line` : T`${line.length} more in line` : active.length ? T`Nothing else in line.` : T`The line is free.`))), (active.length > 0 || line.length > 0 || resting) && el("a", { className: "button", href: "#queue/creating" }, T`See the line`)),
      active.length + stopped.length > 0 && el("ul", { className: "channels making" }, active.map(row), stopped.map((v) => el("li", {}, el("div", {}, el("h3", {}, nameOf(v)), el("p", { className: "error" }, known((v.detail ?? "").replace(/ Raise it with: .*/, "")))), el("a", { className: "button", href: `#video/${encodeURIComponent(v.id)}` }, T`See and resume`)))), more)] : []));
  }

  // ----- What goes out -----
  /** One version of a video: what the person does, or when it goes by itself. */
  function going(v, x) {
    const name = options.platforms[x.platform].name, label = v.posts.some((y) => y.platform === x.platform && y.language !== x.language) ? `${name}, ${languageName(x.language)}` : name, route = `videos/${encodeURIComponent(v.id)}`, error = el("p", { className: "error", role: "alert" });
    const base = `/api/${route}/files/publish/${x.platform}/${encodeURIComponent(x.language)}`, video = `${v.id}-${x.platform}-${x.language}.mp4`, where = { platform: x.platform, language: x.language };
    const setPosted = async (done) => { plan = await api(`${route}/posted`, { ...where, done }); if (v0 !== visit) return; drawPosting(); if (done) notify(T`${name}: posted.`, () => setPosted(false).catch((e) => notify(e.message))); };
    const mark = (done, text, cssClass) => { const b = el("button", { type: "button", className: cssClass, ariaLabel: `${text}: ${label}, ${v.title}`, onclick: () => busy(b, error, () => setPosted(done)) }, text); return b; };
    const line = (state, ...buttons) => el("li", { className: "going" }, el("div", {}, el("strong", {}, label), state && el("p", { className: "hint" }, state)), buttons.length > 0 && el("div", { className: "options" }, buttons), error);
    if (x.way === "auto") return line(x.done ? x.at && Date.parse(x.at) > Date.now() ? T`Already there. Opens to everyone by itself: ${lower(dayText(x.at))}.` : x.visibility === "public" ? T`Published.` : T`Already there, ${lower(SHORT[x.visibility] ?? x.visibility)}.` : x.state === "error" ? known(x.detail) : v.active ? T`Publishing now` : T`Not published yet.`, ...(x.done || v.active ? x.url ? [el("a", { className: "button quiet", href: x.url, target: "_blank", rel: "noreferrer", ariaLabel: `${T`Watch on ${name}`}: ${v.title}` }, T`Watch on ${name}`)] : [] : [el("a", { className: "button", href: `#video/${encodeURIComponent(v.id)}` }, T`Open`)]));
    if (x.done) return line(T`Posted.`, mark(false, T`Undo`, "quiet"));
    const read = async (f) => { const r = await fetch(`${base}/${f}`); if (!r.ok) throw new Error(T`A file from this video wasn't found.`); return (await r.text()).trim(); };
    const words = async () => { const [title, about] = await Promise.all([read("title.txt"), read("description.txt")]), all = `${title}\n\n${about}`; return all.length > options.platforms[x.platform].description ? about : all; };
    const copy = async (text) => { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } };
    const copyAll = el("button", { type: "button", ariaLabel: `${T`Copy text`}: ${label}, ${v.title}`, onclick: () => busy(copyAll, error, async () => notify(await copy(await words()) ? T`Text copied.` : T`Couldn't copy. Download the text file.`)) }, T`Copy text`);
    let held = null;
    const hand = el("button", { type: "button", className: "tinted", ariaLabel: `${T`Send to ${name}`}: ${v.title}`, onclick: () => busy(hand, error, async () => {
      if (!held) { hand.textContent = T`Preparing`; const [text, blob] = await Promise.all([words(), fetch(`${base}/video.mp4`).then((r) => { if (!r.ok) throw new Error(T`A file from this video wasn't found.`); return r.blob(); })]); held = { text, file: new File([blob], video, { type: "video/mp4" }) }; hand.textContent = T`Send to ${name}`; }
      await copy(held.text);
      // The phone only opens the list right after a touch. If the file took long, one more touch opens it.
      try { await navigator.share({ files: [held.file] }); notify(T`The text is copied: paste it in the caption.`); } catch (e) { if (e.name === "NotAllowedError") { hand.textContent = T`Ready: choose ${name}`; } else if (e.name !== "AbortError") throw e; }
    }) }, T`Send to ${name}`);
    return line("", canHand() ? hand : el("a", { className: "button", href: `${base}/video.mp4`, download: video, ariaLabel: `${T`Download video`}: ${label}, ${v.title}` }, T`Download video`), copyAll, mark(true, T`I posted it`, ""));
  }
  /** The ones the person opened stay open when the list is drawn again. */
  const openOnes = new Set();
  function goingVideo(v) {
    const rhythm = plan.rhythms.find((r) => r.channel === v.channelId), error = el("p", { className: "error", role: "alert" }), route = `videos/${encodeURIComponent(v.id)}/schedule`;
    const act = (text, body, notice, cssClass = "quiet") => { const b = el("button", { type: "button", className: cssClass, disabled: v.active, onclick: () => busy(b, error, async () => { plan = await api(route, body()); if (v0 !== visit) return; drawPosting(); notify(notice); }) }, text); return b; };
    const date = el("input", { type: "datetime-local", ariaLabel: T`New date` }), local = (d) => new Date(d - new Date(d).getTimezoneOffset() * 60_000).toISOString().slice(0, 16); if (v.slot) date.value = local(Date.parse(v.slot)); date.min = local(Date.now());
    return el("li", {}, el("details", { open: openOnes.has(v.id), ontoggle: (e) => { if (e.target.open) openOnes.add(v.id); else if (e.target.isConnected) openOnes.delete(v.id); } }, el("summary", { className: v.slot ? "dated" : "" }, v.slot && el("span", { className: "date" }, dayText(v.slot)), el("b", {}, v.title), iconOf("down")),
      el("div", { className: "goings" }, el("ul", {}, v.posts.map((x) => going(v, x))),
        v.slot ? el("details", { className: "move" }, el("summary", {}, T`Change the date`), el("div", { className: "options" }, date, act(T`Save date`, () => { if (!date.value) refuse(date, T`Choose a date and time from now on.`); return { at: new Date(date.value).toISOString() }; }, T`Date saved.`, ""), act(T`Take off the calendar`, () => ({ at: null }), T`It has no date now.`)))
          : rhythm?.on && el("div", {}, act(T`Put on the next free day`, () => ({}), T`It is on the calendar.`, ""), v.posts.some((x) => x.done && x.visibility === "private") && el("p", { className: "hint" }, T`On that day, the private video on YouTube opens to everyone.`)), error)));
  }
  const rhythmText = (r) => (r.on ? T`${r.name}: ${r.days.length === 7 ? T`every day` : listOf(r.days.map((d) => weekday(d)))}, at ${listOf(r.times.map((t) => hour(new Date(`2026-01-01T${t}`))))}` : "");
  function drawPosting() {
    const f = document.activeElement, focus = posting.contains(f) && f.dataset.key;
    const end = new Date().setHours(23, 59, 59, 999), due = plan.items.filter((v) => v.slot && Date.parse(v.slot) <= end), next = plan.items.filter((v) => v.slot && Date.parse(v.slot) > end), dateless = plan.items.filter((v) => !v.slot), on = plan.rhythms.filter((r) => r.on);
    const group = (title, l) => (l.length ? [el("h3", { className: "sub" }, title), el("ul", { className: "outgoing" }, l.map(goingVideo))] : []);
    if (!started) { started = true; for (const v of due.length ? due.slice(0, 2) : dateless.slice(0, 1)) openOnes.add(v.id); }
    if (!plan.items.length && !plan.rhythms.length) return posting.replaceChildren();
    posting.replaceChildren(el("section", { className: "card" }, el("div", { className: "row part-row" }, el("div", {}, el("h2", {}, T`To post`), el("p", { className: "hint" }, on.length ? on.map(rhythmText).join(" · ") : T`Without a calendar, each finished video waits here for you to post it.`)), plan.rhythms.length > 0 && el("a", { className: "button", "data-key": "calendar", href: "#posts" }, T`See the plan`)),
      group(T`For today`, due), group(T`Next days`, next), group(T`Finished, without a date`, dateless), !plan.items.length && el("p", { className: "hint none" }, T`Finished videos show up here, ready to post.`)));
    if (focus) posting.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus();
  }

  const signature = () => JSON.stringify([now.paused, now.until, now.videos.map((v) => [v.id, v.stage, v.step, v.status, v.active, v.queued, Boolean(v.waiting)])]);
  function draw() { before = signature(); drawMaking(); }
  async function refresh(moveFocus = false) {
    const [q, a] = await Promise.all([api("queue"), api("agenda")]);
    if (v0 !== visit) return;
    now = q; updateCount(now.videos);
    if (signature() !== before) draw(); else live();
    // An open date or menu there isn't closed by what happens in the background.
    if (JSON.stringify(a) !== JSON.stringify(plan) && !posting.contains(document.activeElement)) { plan = a; drawPosting(); }
    await drawDeck(moveFocus);
  }
  const watch = () => repeatLater(5000, () => refresh().catch((e) => notify(e.message)).finally(() => { if (v0 === visit) watch(); }));
  draw(); drawPosting(); updateCount(now.videos); await drawDeck(); if (v0 === visit) watch();
}
// ---------- Posts ----------
/** One button for every platform of a video. What already went out stays out, and what waits for a date opens now. */
function publishBox(v, go) {
  const keyFor = (x) => `${x.platform} ${x.language}`, list = el("ul", { className: "channels pick" }), slot = el("div"), said = el("p", { className: "hint", role: "status" }), off = new Set();
  let who = "public";
  const dated = (x) => Boolean(x.at) && Date.parse(x.at) > Date.now(), waits = (x) => x.state === "done" && (dated(x) || x.visibility === "private"), linked = (x) => Boolean(x.account && x.configured);
  const can = (x) => linked(x) && x.state !== "sending" && (x.state !== "done" || waits(x) && (x.onlyPublic || who === "public"));
  const nameFor = (x) => `${options.platforms[x.platform].name}${v.request.languages.length > 1 ? `, ${languageName(x.language)}` : ""}`, chosen = () => v.posts.filter((x) => can(x) && !off.has(keyFor(x)));
  const state = (x) => {
    const [kind, text] = x.state === "sending" ? ["waiting", T`Publishing now`] : x.state === "error" ? ["bad", T`It didn't go out`] : x.state === "done" ? dated(x) ? ["waiting", T`Opens to everyone: ${lower(dayText(x.at))}`] : [waits(x) ? "" : "good", T`Published: ${lower(SHORT[x.visibility] ?? x.visibility)}`] : ["", linked(x) ? T`Not published yet` : T`Account not connected`];
    return el("span", { className: `badge ${kind}` }, text);
  };
  const draw = () => {
    const l = chosen(), names = listOf(l.map(nameFor)), done = v.posts.every((x) => x.state === "done" && !waits(x));
    list.replaceChildren(...v.posts.map((x) => el("li", {}, el("label", {}, el("input", { type: "checkbox", checked: l.includes(x), disabled: v.active || !can(x), onchange: (e) => { if (e.target.checked) off.delete(keyFor(x)); else off.add(keyFor(x)); draw(); } }), el("span", {}, el("strong", {}, nameFor(x)), x.state === "error" && x.detail && el("span", { className: "error" }, known(x.detail)))), state(x))));
    slot.hidden = v.active || !v.posts.some((x) => !x.onlyPublic && linked(x) && (x.state !== "done" || waits(x)));
    go.disabled = v.active || !l.length;
    go.textContent = v.active ? T`Publishing now` : done ? T`Already published everywhere` : !l.length ? T`Choose a platform` : l.length === v.posts.length && l.length > 1 ? T`Publish everywhere now` : l.length === 1 ? T`Publish now on ${nameFor(l[0])}` : T`Publish now on ${l.length} platforms`;
    said.textContent = v.active || !l.length ? "" : [T`Goes to ${names}.`, l.some((x) => x.onlyPublic) && T`On TikTok and Instagram it is always public.`].filter(Boolean).join(" ");
  };
  slot.append(cards(T`Who can watch on YouTube`, [{ value: "public", name: T`Public`, hint: T`Everyone` }, { value: "unlisted", name: T`Unlisted`, hint: T`Anyone with the link` }, { value: "private", name: T`Private`, hint: T`Only you` }], who, (x) => { who = x; draw(); }));
  draw();
  return { parts: [list, slot], said, draw, send: () => api(`videos/${encodeURIComponent(v.id)}/publish-all`, { targets: chosen().map(({ platform, language }) => ({ platform, language })), visibility: who }) };
}
/** The plan of a channel: what goes out on each day, how many videos stay ready and where they are posted. */
const PLAN_CHANNEL = "factory-plan-channel", TIMES = ["18:00", "12:00", "21:00"], NETWORKS = ["tiktok", "instagram"];
async function postsScreen(wanted) {
  const v0 = visit, { rhythms } = await api("agenda");
  if (v0 !== visit) return;
  const head = el("div", {}, el("h1", {}, T`Posts`));
  if (!rhythms.length) return screen.replaceChildren(head, el("section", { className: "card body" }, el("p", {}, T`When a channel has videos, their dates show up here.`), el("div", {}, el("a", { className: "button primary", href: "#new" }, T`New video`))));
  let last = null; try { last = localStorage.getItem(PLAN_CHANNEL); } catch { /* it opens the first one */ }
  const id = [wanted, last].find((x) => rhythms.some((r) => r.channel === x)) ?? rhythms[0].channel, route = `plan/${encodeURIComponent(id)}`;
  try { localStorage.setItem(PLAN_CHANNEL, id); } catch { /* no space: it isn't remembered */ }
  let p = await api(route), found = null, all = false, before = "";
  if (v0 !== visit) return;
  const switcher = rhythms.length > 1 ? el("select", { ariaLabel: T`Channel`, onchange: (e) => { location.hash = `posts/${encodeURIComponent(e.target.value)}`; } }, rhythms.map((r) => el("option", { value: r.channel, selected: r.channel === id }, r.name))) : el("p", { className: "hint" }, p.name);
  head.append(switcher);
  const setup = el("div"), summary = el("div"), next = el("div"), plan = el("div"), accounts = el("div"), parts = [setup, summary, next, plan, accounts];
  screen.replaceChildren(head, ...parts);
  const problem = () => el("p", { className: "error", role: "alert" });
  const clock = (t) => hour(new Date(`2026-01-01T${t}`)), day = (iso) => new Date(iso).toLocaleDateString(FORMATS, { weekday: "long", day: "numeric", month: "long" });
  const wide = (x) => `${options.platforms[x.platform].name}${p.languages.length > 1 ? `, ${languageName(x.language)}` : ""}`;

  /** Redraws without losing the place of the keyboard. */
  function draw() {
    const f = document.activeElement, key = screen.contains(f) && f.dataset.key;
    before = JSON.stringify(p);
    setup.replaceChildren(...(p.missing ? [connectCard()] : [])); summary.replaceChildren(summaryCard()); next.replaceChildren(nextCard()); plan.replaceChildren(planCard()); accounts.replaceChildren(accountsCard());
    for (const x of parts) x.hidden = !x.firstChild;
    if (key) screen.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }
  const change = async (x, error, notice) => { error.textContent = ""; try { p = await api(route, x); } catch (e) { error.textContent = e.message; return; } if (v0 !== visit) return; draw(); if (notice) notify(notice); };

  // ----- Connecting -----
  async function test() {
    const r = await api(`${route}/test`, {}); if (v0 !== visit) return;
    found = r.found; p = r.plan; draw();
    notify(p.outside.length ? T`Connected: ${listOf(p.outside.map(wide))}.` : found.length ? T`The key works. Choose the accounts below.` : T`The key works, but there is no TikTok or Instagram in Buffer yet.`);
  }
  function connectCard() {
    const error = problem(), go = el("button", { type: "button", className: "primary", "data-key": "test", onclick: () => busy(go, error, test) }, T`I pasted it, test`);
    return el("section", { className: "card" }, el("div", { className: "row part-row" }, el("div", {}, el("h2", {}, T`Connect TikTok and Instagram`), el("p", { className: "hint" }, T`Free for up to 3 accounts, through Buffer, a scheduling service. YouTube stays direct.`))),
      el("ol", { className: "numbered" },
        el("li", {}, el("div", {}, el("b", {}, T`Create your account in Buffer`), el("p", { className: "hint" }, T`Choose the free plan.`), el("div", { className: "options" }, el("a", { className: "button", href: "https://buffer.com/", target: "_blank", rel: "noreferrer" }, T`Open Buffer`)))),
        el("li", {}, el("div", {}, el("b", {}, T`Connect TikTok and Instagram there`), el("p", { className: "hint" }, T`Instagram must be a professional account.`))),
        el("li", {}, el("div", {}, el("b", {}, T`Create the key and paste it in the .env file`), el("p", { className: "hint" }, T`In Buffer, open Settings, API, and mark the permissions for posts and assets.`), el("p", { className: "hint" }, T`Paste it in the line below. The key stays only on your computer.`, " ", el("code", {}, "BUFFER_API_KEY=")), el("div", { className: "options" }, el("a", { className: "button", href: "https://publish.buffer.com/settings/api", target: "_blank", rel: "noreferrer" }, T`Open the keys page`), go), error))));
  }
  function accountsCard() {
    const error = problem(), badge = (on) => el("span", { className: `badge ${on ? "good" : ""}` }, on ? T`Connected` : T`Not connected`);
    const outside = p.missing ? [] : NETWORKS.flatMap((platform) => p.languages.map((language) => {
      const a = p.outside.find((x) => x.platform === platform && x.language === language), l = found?.filter((x) => x.platform === platform), label = wide({ platform, language });
      const pick = l?.length > 0 && el("select", { ariaLabel: T`Account for ${label}`, "data-key": `pick ${label}`, onchange: async (e) => {
        const chosen = e.target.value; error.textContent = "";
        try { p = chosen ? await api(`accounts/${encodeURIComponent(id)}/link`, { platform, language, account: chosen }) : (await api(`accounts/${encodeURIComponent(id)}/disconnect`, { platform, language }), await api(route)); } catch (x) { error.textContent = x.message; return; }
        if (v0 !== visit) return; draw(); notify(chosen ? T`${label} is connected.` : T`${label} was disconnected.`);
      } }, el("option", { value: "" }, T`None`), l.map((x) => el("option", { value: x.id, selected: a?.name === x.name, disabled: Boolean(x.problem) }, x.name)));
      return el("li", {}, el("div", {}, el("b", {}, label), el("p", { className: "hint" }, a ? T`${a.name}, through Buffer. ${number(a.waiting)} of ${number(a.limit)} places used.` : T`Through Buffer`), l?.filter((x) => x.problem).map((x) => el("p", { className: "error" }, `${x.name}: ${known(x.problem)}`)), found && !l.length && el("p", { className: "hint" }, T`This network isn't in Buffer yet.`)), pick, badge(a));
    }));
    const tube = el("li", {}, el("div", {}, el("b", {}, "YouTube"), el("p", { className: "hint" }, p.youtube.accounts.length ? T`${listOf(p.youtube.accounts.map((a) => a.name))}, directly from here` : T`Directly from here`)), !p.youtube.accounts.length && el("a", { className: "button", href: `#accounts/${encodeURIComponent(id)}` }, T`Connect YouTube`), badge(p.youtube.accounts.length));
    const look = el("button", { type: "button", "data-key": "look", onclick: () => busy(look, error, test) }, T`Choose accounts`);
    return el("section", { className: "card" }, el("div", { className: "row part-row" }, el("div", {}, el("h2", {}, T`Accounts`)), !p.missing && look), el("ul", { className: "nets" }, outside, tube), error,
      !p.missing && el("div", { className: "footer" }, el("p", { className: "hint" }, T`When a video goes out, the next one takes its place. On TikTok it goes with the AI label.`)));
  }

  // ----- The summary -----
  function summaryCard() {
    const r = p.rhythm, error = problem(), total = p.items.length + p.undated.length, days = r.days.length === 7 ? T`every day` : listOf(r.days.map((d) => weekday(d)));
    const figure = (value, text, small) => el("div", {}, el("strong", { className: small ? "small" : "" }, value), el("span", {}, text));
    const names = [...p.outside.map((a) => options.platforms[a.platform].name), ...(p.youtube.accounts.length ? ["YouTube"] : [])];
    const warn = (title, text, action) => el("div", { className: "notice-row" }, el("div", {}, el("b", {}, title), text && el("p", { className: "hint" }, text)), action);
    return el("section", { className: "card" }, el("div", { className: "body" }, el("label", { className: "switch" }, el("span", {}, el("b", {}, T`Post by itself`), el("small", {}, r.on ? [T`${days}, at ${listOf(r.times.map(clock))}`, names.length && listOf([...new Set(names)])].filter(Boolean).join(" · ") : r.ahead ? T`Turn it on to give dates to the finished videos and make the next ones by themselves.` : T`Turn it on to give dates to the finished videos.`)), el("input", { type: "checkbox", role: "switch", "data-key": "on", checked: r.on, onchange: (e) => change({ on: e.target.checked }, error, e.target.checked ? T`Posting by itself is on.` : T`It is off. What already has a date still goes out.`) })), error),
      el("div", { className: "figures" }, figure(number(total), total === 1 ? T`video to post` : T`videos to post`), figure(number(r.days.length * r.times.length), T`a week`), figure(p.until ? new Date(p.until).toLocaleDateString(FORMATS, { day: "numeric", month: "short", year: "numeric" }) : "–", T`is how far they last`, true)),
      p.halted && warn(T`The factory stopped making videos`, T`${number(p.stopped.length)} videos stopped with an error. See what happened before going on.`, el("a", { className: "button", href: `#video/${encodeURIComponent(p.stopped[0].id)}` }, T`See the first one`)),
      p.waiting > 0 && warn(p.waiting === 1 ? T`1 video waits for you` : T`${number(p.waiting)} videos wait for you`, p.empty && T`If you don't approve them, the first day without a video is ${day(p.empty)}.`, el("a", { className: `button ${p.missing ? "" : "primary"}`, href: "#today" }, T`Approve now`)));
  }

  // ----- What goes out -----
  const STATES = { ready: [T`Ready`, "good"], waiting: [T`Needs your approval`, "waiting"], making: [T`Being made`, ""], later: [T`Will be made`, ""], stopped: [T`Stopped`, "bad"] };
  /** Posts a finished video without waiting for its day, after the person sees where it goes. */
  function nowButton(v, error) {
    const b = el("button", { type: "button", className: "quiet", "data-key": `now ${v.id}`, ariaLabel: T`Post now: ${v.title}`, onclick: () => busy(b, error, async () => {
      const video = await api(`videos/${encodeURIComponent(v.id)}`); if (v0 !== visit) return;
      const inside = el("div", { className: "everywhere" }); let box;
      openDialog(T`Post now`, [el("p", {}, el("b", {}, v.title)), v.slot && el("p", { className: "hint" }, T`Its date is ${lower(dayText(v.slot))}. If it goes out everywhere, that date is free for the next video you approve.`), inside], async () => { await box.send(); p = await api(route); return T`Publishing started.`; }, null, () => { if (v0 === visit) draw(); }, { save: T`Post now` });
      box = publishBox(video, dialog.querySelector("button[type=submit]")); inside.append(...box.parts, box.said);
    }) }, T`Post now`);
    return b;
  }
  function nextCard() {
    const error = problem(), shown = all ? p.items : p.items.slice(0, 8), rest = p.items.length - shown.length;
    const row = (v) => {
      const [text, cssClass] = v.active && v.state === "ready" ? [T`Publishing now`, "waiting"] : STATES[v.stopped ? "stopped" : v.state];
      const swap = v.swap && !(v.active && v.state === "ready") && el("button", { type: "button", className: "quiet", "data-key": `swap ${v.id}`, ariaLabel: T`Swap places: ${v.title}`, onclick: () => busy(swap, error, async () => { const other = p.items.find((x) => x.id === v.swap); p = await api(`${route}/swap`, { a: v.id, b: v.swap }); if (v0 !== visit) return; draw(); notify(T`It changed places with "${other.title}".`); }) }, T`Swap`);
      return el("li", {}, el("time", { dateTime: v.slot }, dayText(v.slot)), el("div", {}, el("a", { href: `#video/${encodeURIComponent(v.id)}` }, v.title), v.series && el("p", { className: "hint" }, v.series)), el("div", { className: "end" }, el("span", { className: `badge ${cssClass}` }, text), v.state === "ready" && !v.active && nowButton(v, error), swap));
    };
    const place = (v) => { const b = !v.active && el("button", { type: "button", "data-key": `place ${v.id}`, ariaLabel: `${T`Put on the next free day`}: ${v.title}`, onclick: () => busy(b, error, async () => { await api(`videos/${encodeURIComponent(v.id)}/schedule`, {}); p = await api(route); if (v0 !== visit) return; draw(); notify(T`It is on the calendar.`); }) }, T`Put on the next free day`); return el("li", { className: "no-date" }, el("div", {}, el("a", { href: `#video/${encodeURIComponent(v.id)}` }, v.title), v.series && el("p", { className: "hint" }, v.series), v.opens && el("p", { className: "hint" }, T`On that day, the private video on YouTube opens to everyone.`)), el("div", { className: "end" }, v.active ? el("span", { className: "badge waiting" }, T`Publishing now`) : [nowButton(v, error), b])); };
    return el("section", { className: "card" }, el("div", { className: "row part-row" }, el("div", {}, el("h2", {}, T`Next posts`), el("p", { className: "hint" }, p.rhythm.on ? T`Only what you approved goes out.` : T`This is how it will be when you turn it on.`))),
      p.items.length ? el("ul", { className: "days" }, shown.map(row)) : el("p", { className: "hint none" }, T`No videos to post. Create some and they show up here with a date.`), error,
      (rest > 0 || all && p.items.length > 8) && el("div", { className: "footer" }, el("p", { className: "hint" }, rest > 0 ? T`And ${number(rest)} more after these.` : ""), el("button", { type: "button", "data-key": "all", ariaExpanded: String(all), onclick: () => { all = !all; draw(); } }, all ? T`Show less` : T`See all`)),
      p.undated.length > 0 && [el("h3", { className: "sub" }, T`Finished, without a date`), el("ul", { className: "days" }, p.undated.map(place))]);
  }

  // ----- The plan -----
  function planCard() {
    const r = p.rhythm, error = problem(), set = (x) => change(x, error);
    const keyed = (box, name) => { box.querySelectorAll("input").forEach((i) => { i.dataset.key = `${name} ${i.value}`; }); return box; };
    const howMany = choice(T`Videos a day`, [1, 2, 3].map((n) => ({ value: n, name: number(n) })), [r.times.length], { changed: ([n]) => set({ times: [...r.times, ...TIMES.filter((t) => !r.times.includes(t))].slice(0, Number(n)) }) });
    const times = el("fieldset", {}, el("legend", {}, r.times.length > 1 ? T`Times` : T`Time of day`), el("div", { className: "options" }, r.times.map((t, i) => el("input", { type: "time", value: t, required: true, "data-key": `time ${i}`, ariaLabel: T`Time of video ${i + 1}`, onchange: (e) => e.target.value && set({ times: r.times.map((x, k) => (k === i ? e.target.value : x)) }) }))));
    const days = choice(T`Days`, [0, 1, 2, 3, 4, 5, 6].map((d) => ({ value: d, name: weekday(d) })), r.days, { multiple: true, changed: (l) => { if (!l.length) { draw(); plan.querySelector(".error").textContent = T`Choose at least one day of the week.`; return; } set({ days: l.map(Number) }); } });
    const order = choice(T`Order`, [{ value: "mix", name: T`Mix the subjects`, hint: T`Never two of the same in a row, while there are others` }, { value: "series", name: T`One series at a time`, hint: T`Finishes a subject and goes to the next` }], [r.order], { frames: true, changed: ([x]) => set({ order: x }) });
    const stock = choice(T`How many days to keep ready`, [...[3, 7, 14].map((n) => ({ value: n, name: T`${number(n)} days` })), { value: 0, name: T`I send them myself` }], [r.ahead], { changed: ([n]) => set({ ahead: Number(n) }) });
    return el("section", { className: "card" }, el("div", { className: "row part-row" }, el("div", {}, el("h2", {}, T`Plan of the channel`), el("p", { className: "hint" }, T`Change it whenever you want. What isn't finished gets new dates right away.`))),
      el("div", { className: "plan" }, keyed(howMany, "many"), times, keyed(days, "day"), keyed(order, "order"), el("div", {}, keyed(stock, "ahead"), el("p", { className: "hint" }, r.ahead ? T`The factory makes only what is missing to have ${number(r.ahead)} days ready. The others wait, without using your AI plan.` : T`Nothing is made by itself. You send the videos on the Queue screen.`), r.ahead > 0 && p.work > 0 && el("p", { className: "hint" }, T`AI work: about ${ahead(p.work * r.times.length)} a day.`)), error));
  }

  draw();
  const watch = () => repeatLater(8000, async () => {
    try { const x = await api(route); if (v0 === visit && JSON.stringify(x) !== before && !screen.contains(document.activeElement?.closest("input[type=time], select"))) { p = x; draw(); } } catch (e) { notify(e.message); }
    if (v0 === visit) watch();
  });
  watch();
}

/** A change being written on Today isn't lost by leaving. */
let touchedDeck = false;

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
document.querySelectorAll("nav a").forEach((a) => { a.querySelector("span").textContent = { "#today": T`Today`, "#settings": T`Settings`, "#new": T`New video`, "#queue": T`Queue`, "#videos": T`Videos`, "#posts": T`Posts`, "#channels": T`Channels`, "#styles": T`Styles`, "#ais": T`AIs` }[a.hash]; });
document.querySelector("nav").ariaLabel = T`Screens`;
for (const id of ["theme", "appearance"]) document.getElementById(id).ariaLabel = T`Theme`;
document.getElementById("theme").title = T`Theme`;
{
  const names = { en: "English", ...Object.fromEntries(Object.entries(dictionaries).map(([k, d]) => [k, d.name])) }, short = (k) => k.split("-")[0].toUpperCase(), button = document.getElementById("language"), menu = document.getElementById("languages");
  button.querySelector("span").textContent = short(locale); button.title = menu.ariaLabel = T`Language of the screens`; button.ariaLabel = `${T`Language of the screens`}: ${names[locale]}`;
  // The texts are read once, so the page opens again in the new language.
  menu.append(...Object.entries(names).map(([k, name]) => el("button", { type: "button", role: "menuitemradio", ariaChecked: String(k === locale), lang: k, onclick: () => { menu.hidePopover(); if (k === locale) return; try { localStorage.setItem(LANGUAGE, k); } catch { /* no space: stays as it is */ } location.reload(); } }, el("span", { ariaHidden: "true" }, short(k)), name)));
  const all = [...menu.children];
  menu.addEventListener("toggle", (e) => { if (e.newState === "open") menu.querySelector("[aria-checked=true]").focus(); });
  menu.addEventListener("keydown", (e) => { const i = all.indexOf(document.activeElement), to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: -1 }[e.key]; if (to === undefined) return; e.preventDefault(); all.at(to % all.length).focus(); });
}

// ---------- What is being done now ----------
const SENDS = "M12 16V5M7 10l5-5 5 5M5 19h14", FLASK = "M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.800 3h10.400a2 2 0 0 0 1.800-3l-5-9V3", REDOES = "M19 12a7 7 0 1 1-2.100-5M19 4v4h-4", PAUSED = "M9 6v12M15 6v12";
const TRIES = { script: T`Another script`, line: T`Another line`, drawing: T`Another drawing`, review: T`Another review` }, KINDS_OF_TEST = { text: T`Text`, media: T`Picture and video`, translation: T`Translation`, review: T`Review` };
/** Each thing in words: name, what is happening, how long is left, the picture of it and where it opens. */
function inWords(x) {
  const video = `#video/${encodeURIComponent(x.id)}`, parts = x.total && T`${x.done} of ${x.total} answers`;
  if (x.kind === "video") { const p = x.work?.part; return { name: x.name, text: x.what === "scenes" && p ? T`Scenes: ${p.done} of ${p.total}` : STEPS[x.what], left: x.work && ahead(x.work.stops ? x.work.next : x.work.left), percent: x.work?.percent, href: video }; }
  if (x.kind === "post") return { name: x.name, text: x.what ? T`Sending to ${x.what}` : T`Finishing up`, icon: SENDS, href: video };
  if (x.kind === "try") return { name: x.name, text: TRIES[x.what], icon: REDOES, href: video };
  if (x.kind === "kit") return { name: x.name, text: T`Launch kit`, icon: REDOES, href: `#kit/${encodeURIComponent(x.id)}` };
  return { name: T`AI test: ${KINDS_OF_TEST[x.what]}`, text: parts, icon: FLASK, href: "#ais/test" };
}
/** The circle fills with the progress. Without a known progress, it shows what kind of work it is. */
function ring(x, still = false) {
  const e = el("span", { className: `ring${still ? "" : " live"}`, ariaHidden: "true" }, x.percent === undefined ? typeof x.icon === "string" ? drawIcon(x.icon) : x.icon : el("span", {}, percent(x.percent / 100)));
  e.style.setProperty("--p", x.percent ?? 0); return e;
}
const doingBox = document.getElementById("doing"), doingButtons = document.querySelectorAll("button.doing"), WORK_PAGES = 5000;
let work = null, workSeen = "", workTimer;
function lookAgain(ms) { clearTimeout(workTimer); workTimer = setTimeout(look, ms); }
async function look() {
  clearTimeout(workTimer);
  if (document.hidden) return;
  let answer = null;
  try { const r = await fetch("/api/doing"); if (r.ok) answer = await r.json(); } catch { /* the factory is closed: says so */ }
  const seen = JSON.stringify(answer);
  if (seen !== workSeen || !doingButtons[0].firstChild) { workSeen = seen; work = answer; drawWork(); }
  lookAgain(answer?.now.length ? WORK_PAGES : 3 * WORK_PAGES);
}
function drawWork() {
  const l = work?.now.map(inWords) ?? [], first = l[0], line = work?.line ?? 0, resting = work && (work.until || work.paused), many = l.length > 1 || line > 0;
  const lineText = line ? T`${number(line)} in line` : null, rest = work?.until ? T`Back around ${hour(work.until)}` : null;
  const [icon, name, text, short] = first ? [ring(first), first.name, many ? [l.length > 1 && T`+${l.length - 1} now`, lineText].filter(Boolean).join(" · ") : [first.text, first.left].filter(Boolean).join(" · "), l.length > 1 ? T`${l.length} now` : first.left ?? T`Working`]
    : !work ? [ring({ icon: iconOf("alert") }, true), T`No answer`, T`Check that the factory is open`, T`No answer`]
    : resting && line ? [ring({ icon: PAUSED }, true), work.until ? T`Claude plan resting` : T`Line paused`, [rest, lineText].filter(Boolean).join(" · "), T`Paused`]
    : line ? [ring({ icon: iconOf("clock") }, true), T`Waiting to start`, lineText, lineText]
    : [ring({ icon: iconOf("check") }, true), T`All quiet`, work.ready ? T`${number(work.ready)} ready to create` : T`Nothing in line`, T`All quiet`];
  doingButtons.forEach((b, i) => { b.title = b.ariaLabel = [name, text].filter(Boolean).join(". "); b.classList.toggle("many", Boolean(first && many)); b.classList.toggle("quiet-now", Boolean(work && !first && !line)); b.replaceChildren(i ? icon.cloneNode(true) : icon, i ? el("span", {}, short) : el("span", {}, el("b", {}, name), el("small", {}, text))); });
  if (doingBox.open) drawList(l);
}
function drawList(l) {
  const focused = doingBox.contains(document.activeElement) ? document.activeElement.dataset.key : null, close = el("button", { type: "button", className: "quiet", "data-key": "close", onclick: () => doingBox.close() }, T`Close`), { next = [], line = 0, paused, until } = work ?? {};
  const row = (key, icon, x) => el("li", {}, el("a", { href: x.href, "data-key": `${key} ${x.href}`, onclick: () => doingBox.close() }, icon, el("span", {}, el("b", {}, x.name), el("small", {}, [x.text, x.left && T`about ${x.left} left`].filter(Boolean).join(" · ")))));
  const starts = (v, i) => ({ name: v.name, href: `#video/${encodeURIComponent(v.id)}`, text: v.free ? T`Waiting for a free AI` : until ? T`Back around ${hour(until)}` : paused ? T`Line paused` : v.start ? T`Starts in about ${ahead(v.start)}` : T`In line` });
  doingBox.replaceChildren(el("div", { className: "row" }, el("h2", { id: "doing-title" }, l.length ? T`Working now` : T`All quiet`), close),
    ...[l.length > 0 && el("ul", {}, l.map((x) => row("now", ring(x), x))), next.length > 0 && el("h3", {}, T`Next`), next.length > 0 && el("ul", {}, next.map((v, i) => row("next", el("span", { className: "ring still", ariaHidden: "true" }, el("span", {}, String(i + 1))), starts(v))))].filter(Boolean),
    el("div", { className: "end" }, line > next.length ? el("a", { href: "#queue/creating", "data-key": "all", onclick: () => doingBox.close() }, T`See all ${number(line)} in line`) : el("p", { className: "hint" }, T`You can leave the page. The work goes on.`)));
  if (focused) (doingBox.querySelector(`[data-key="${CSS.escape(focused)}"]`) ?? close).focus();
}
doingButtons.forEach((b) => b.addEventListener("click", () => {
  const l = work?.now.map(inWords) ?? [];
  if (!work) return look();
  if (l.length === 1 && !work.line) { location.hash = l[0].href; return; }
  if (!l.length && !work.line) { location.hash = "#queue"; return; }
  drawList(l); doingBox.showModal();
}));
doingBox.addEventListener("click", (e) => { if (e.target === doingBox) doingBox.close(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) look(); });
look();
async function open(moveFocus = true) {
  const [which, id, extra] = (/^#(today|new|settings|channels(?:\/groups)?|styles|ais(?:\/\w+)?|queue(?:\/\w+)?|posts(?:\/.+)?|videos|video\/(.+)|accounts\/(.+)|kit\/(.+))$/.exec(location.hash)?.[1] ?? "today").split("/"), menu = { video: "videos", accounts: "channels", kit: "channels" }[which] ?? which, v = ++visit;
  const current = [`#${menu}`, ["posts", "channels", "styles", "ais"].includes(menu) && "#settings"];
  document.querySelectorAll("nav a").forEach((a) => (current.includes(a.hash) ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  document.title = `${{ today: T`Today`, settings: T`Settings`, channels: T`Channels`, styles: T`Styles`, ais: T`AIs`, queue: T`Queue`, videos: T`Videos`, posts: T`Posts`, video: T`Video`, accounts: T`Publishing`, kit: T`Launch kit`, new: T`New video` }[which]} · Video Factory`;
  
  document.body.dataset.screen = menu;
  if (dialog.open) dialog.close();
  if (doingBox.open) doingBox.close();
  notice.replaceChildren();
  try {
    await reload();
    if (v !== visit) return;
    if (which === "video") await videoScreen(decodeURIComponent(id), extra); else if (which === "accounts") await accountsScreen(decodeURIComponent(id)); else if (which === "kit") await kitScreen(decodeURIComponent(id), extra); else if (which === "queue") await queueScreen(id); else if (which === "posts") await postsScreen(id && decodeURIComponent(id)); else await { channels: id === "groups" ? groupsScreen : channelsScreen, styles: stylesScreen, ais: aisScreen, videos: videosScreen, new: newVideo, today: todayScreen, settings: settingsScreen }[which](id);
    if (!["videos", "today", "queue"].includes(menu)) api("videos").then(updateCount, () => {});
  }
  catch (e) { screen.replaceChildren(el("p", { className: "error", role: "alert" }, e.message), el("div", {}, el("button", { type: "button", onclick: () => open() }, T`Try again`))); }
  if (moveFocus) screen.focus();
}
/** Leaving with an unsaved form asks first; staying puts the address back. */
let address = location.href;
addEventListener("hashchange", () => {
  if (!canLeave()) { history.pushState(null, "", address); return; }
  touchedDeck = false; address = location.href; open();
});
addEventListener("beforeunload", (e) => { if ((dialog.open && touched) || touchedDeck || anyDirty()) e.preventDefault(); });
open(false);
