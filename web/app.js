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
  catch { throw new Error("The factory didn't respond. Check that it is open in the terminal."); }
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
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
  notice.replaceChildren(text, ...(undo ? [el("button", { type: "button", onclick: undo }, "Undo")] : []));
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
function choice(title, items, checkedOnes, { multiple = false, frames = false, changed = () => {} } = {}) {
  const name = `e${++serial}`;
  const inputs = items.map((i) => el("input", { type: multiple ? "checkbox" : "radio", name: name, value: i.value, checked: checkedOnes.includes(i.value), disabled: Boolean(i.missing), onchange: () => changed(read()) }));
  const read = () => inputs.filter((x) => x.checked).map((x) => x.value);
  const box = el("fieldset", {}, el("legend", {}, title), el("div", { className: frames ? "frames" : "options" }, items.map((i, k) => {
    const dot = i.color && el("span", { className: "color", ariaHidden: "true" }); if (dot) dot.style.background = i.color;
    return el("label", { className: "option" }, inputs[k], i.picture !== undefined && thumb(i.picture), dot, el("span", {}, i.name), (i.missing || i.hint) && el("small", {}, i.missing || i.hint));
  })));
  return Object.assign(box, { read });
}
const checkboxes = (title, items, checkedOnes) => {
  const e = items.map(([value, name]) => ({ name, c: el("input", { type: "checkbox", value: value, checked: checkedOnes.includes(value) }) }));
  return Object.assign(el("fieldset", {}, el("legend", {}, title), e.map((x) => el("label", { className: "check" }, x.c, x.name))), { read: () => e.filter((x) => x.c.checked).map((x) => x.c.value), boxes: e.map((x) => x.c) });
};
const rows = (t) => t.split("\n").map((x) => x.trim()).filter(Boolean);
const GATES = [["script", "Script"], ["preview", "Preview"], ["publishing", "Publishing"]];
const activeOnes = () => options.groups.filter((g) => !g.archived).map((g) => ({ ...g, channels: g.channels.filter((c) => !c.archived) }));
const languageName = (id) => { const n = options.languages[id]?.name ?? id; return n[0].toUpperCase() + n.slice(1); };
const languageItems = () => Object.keys(options.languages).map((v) => ({ value: v, name: languageName(v) }));
const platformItems = () => Object.entries(options.platforms).map(([v, d]) => ({ value: v, name: d.name }));
const listOf = (l) => new Intl.ListFormat("en").format(l);
const dollars = (v) => v.toLocaleString("en-US", { style: "currency", currency: "USD" });

// ---------- New video ----------
const DRAFT = "factory-draft";
const saved = () => { try { return JSON.parse(localStorage.getItem(DRAFT)) ?? {}; } catch { return {}; } };
const NAMES = { "claude-code": "Claude Code", codex: "Codex", openrouter: "OpenRouter", edge: "Edge, free" };

function newVideo() {
  const groups = activeOnes().filter((g) => g.channels.length);
  if (!groups.length) return screen.replaceChildren(el("h1", {}, "New video"), el("div", { className: "card body" }, el("p", {}, "To create a video, add a group and at least one channel in it."), el("div", {}, el("button", { type: "button", className: "primary", onclick: () => { location.hash = "channels"; } }, "Add channels"))));

  const r = saved(), S = { topic: "", duration: 90, scenes: "code", limit: 0, ...r };
  const channelOf = (id) => groups.flatMap((g) => g.channels).find((c) => c.id === id);
  let channel = channelOf(S.channel) ?? groups[0].channels[0], group = groups.find((g) => g.id === channel.group);
  const ofChannel = !channelOf(r.channel);
  S.languages = (ofChannel ? channel.languages : S.languages ?? channel.languages).filter((x) => options.languages[x]);
  S.platforms = (ofChannel ? channel.platforms : S.platforms ?? channel.platforms).filter((x) => options.platforms[x]);

  const topic = el("textarea", { rows: 2, maxLength: 500, value: S.topic, placeholder: "Why ice floats", oninput: () => { S.topic = topic.value; error.textContent = ""; store(); } });
  const channelSlot = el("div"), languageSlot = el("div"), platformSlot = el("div"), approveSlot = el("div"), styleSlot = el("div");
  const languages = () => languageSlot.replaceChildren(choice("Languages", languageItems().map((i) => ({ ...i, hint: S.languages.length > 1 && S.languages[0] === i.value ? "original" : null })), S.languages, { multiple: true, changed: (v) => {
    // Keeps the order of choice: the first is the original.
    S.languages = [...S.languages.filter((x) => v.includes(x)), ...v.filter((x) => !S.languages.includes(x))];
    const focused = document.activeElement?.value; languages(); languageSlot.querySelector(`input[value="${CSS.escape(focused ?? "")}"]`)?.focus(); summary();
  } }));
  const networks = () => platformSlot.replaceChildren(choice("Where you'll publish", platformItems(), S.platforms, { multiple: true, changed: (v) => { S.platforms = v; summary(); } }));
  const approve = () => {
    const f = checkboxes("Stop for my approval", GATES, [...(S.approve ?? GATES.map((p) => p[0])), ...group.alwaysApprove]);
    f.boxes.forEach((c) => { c.disabled = group.alwaysApprove.includes(c.value); c.addEventListener("change", () => { S.approve = f.read(); summary(); }); });
    if (group.alwaysApprove.length) f.append(el("p", { className: "hint" }, `The group ${group.name} always requires: ${listOf(GATES.filter((p) => group.alwaysApprove.includes(p[0])).map((p) => p[1].toLowerCase()))}.`));
    approveSlot.replaceChildren(f);
  };
  // The draft may name a style that was archived since.
  if (S.style && (!styleOf(S.style) || styleOf(S.style).archived)) S.style = "";
  const styles = () => {
    const usual = styleOf(channel.style);
    styleSlot.replaceChildren(choice("Style", [{ value: "", name: "Same as the channel", hint: usual?.name ?? "The look written in it", picture: pictureOf(usual) }, ...options.styles.filter((s) => !s.archived && s.id !== channel.style).map((s) => ({ value: s.id, name: s.name, picture: pictureOf(s) }))], [S.style ?? ""], { frames: true, changed: ([v]) => { S.style = v; summary(); } }));
  };
  const useChannel = (c) => { S.style = ""; channel = c; S.channel = c.id; S.languages = [...c.languages]; S.platforms = [...c.platforms]; languages(); networks(); approve(); styles(); summary(); };
  const channels = () => channelSlot.replaceChildren(choice("Channel", group.channels.map((c) => ({ value: c.id, name: c.name })), [channel.id], { changed: ([v]) => useChannel(channelOf(v)) }));
  const groupChoice = choice("Group", groups.map((g) => ({ value: g.id, name: g.name, color: g.colors[0] })), [group.id], { changed: ([v]) => { group = groups.find((g) => g.id === v); channel = group.channels[0]; channels(); useChannel(channel); } });

  const missing = (kind) => { const p = options.providers[kind]; return p.some((x) => !x.missing) ? null : p[0].missing; };
  const sceneItems = [{ value: "code", name: "Animation", hint: "Made in code" }, { value: "image", name: "AI images", hint: "OpenRouter, paid", missing: missing("image") }, { value: "video", name: "AI video", hint: "OpenRouter, paid", missing: missing("video") }, { value: "stock", name: "Stock footage", hint: "Pexels, free", missing: missing("stock") }];
  if (sceneItems.find((i) => i.value === S.scenes)?.missing !== null && S.scenes !== "code") S.scenes = "code";
  const reasons = [...new Set(sceneItems.map((i) => i.missing).filter(Boolean))].map((r) => `${listOf(sceneItems.filter((i) => i.missing === r).map((i) => i.name))}: ${r}`);
  const scenes = choice("How the scenes are made", sceneItems.map((i) => ({ ...i, missing: i.missing && "Needs setup" })), [S.scenes], { frames: true, changed: ([v]) => { S.scenes = v; media(); summary(); } });
  const time = el("span"), duration = el("input", { type: "range", min: 15, max: 600, step: 15, value: S.duration, oninput: () => { S.duration = Number(duration.value); summary(); } });
  const ceiling = el("span"), limit = el("input", { type: "range", min: 0, max: 50, step: 1, value: S.limit, oninput: () => { S.limit = Number(limit.value); summary(); } });

  const free = (n) => !options.providers.text.find((x) => x.name === n)?.missing, mine = !free("claude-code") && free("codex") ? "codex" : "claude-code";
  S.providers = { script: mine, scenes: mine, translation: mine, review: mine, voice: "edge", ...S.providers };
  // A choice saved before may name a program that is no longer here.
  if (mine === "codex") for (const k of ["script", "scenes", "translation", "review"]) if (S.providers[k] === "claude-code") S.providers[k] = mine;
  const who = (role, name, kind) => {
    const [current, ...m] = S.providers[role].split("/"), id = `q-${role}`;
    const model = el("input", { type: "text", className: "full", value: m.join("/"), placeholder: kind === "voice" ? "author/model#voice" : "author/model", ariaLabel: `OpenRouter model for ${name.toLowerCase()}`, hidden: current !== "openrouter", oninput: () => run() });
    const list = el("select", { id, onchange: () => run() }, options.providers[kind].map((p) => el("option", { value: p.name, disabled: Boolean(p.missing), selected: p.name === current }, `${NAMES[p.name] ?? p.name}${p.missing ? " (unavailable)" : ""}`)));
    const run = () => { model.hidden = list.value !== "openrouter"; S.providers[role] = list.value === "openrouter" ? `openrouter/${model.value.trim()}` : list.value; summary(); };
    return [el("label", { htmlFor: id }, name), list, model];
  };
  const missingList = [...new Set(["text", "voice"].flatMap((t) => options.providers[t]).filter((p) => p.missing).map((p) => `${NAMES[p.name] ?? p.name}: ${p.missing}`))];
  const mediaSlot = el("div");
  const media = () => {
    if (S.scenes !== "image" && S.scenes !== "video") return mediaSlot.replaceChildren();
    const role = S.scenes; S.providers[role] ??= role === "image" ? "openrouter/google/gemini-nano-banana-3" : "openrouter/google/veo-3.1-lite";
    const m = el("input", { type: "text", value: S.providers[role].replace("openrouter/", ""), oninput: () => { S.providers[role] = `openrouter/${m.value.trim()}`; summary(); } });
    mediaSlot.replaceChildren(field(role === "image" ? "OpenRouter image model" : "OpenRouter video model", m));
  };

  const total = el("strong"), cost = el("p", { className: "hint" }), hint = el("span", { className: "hint" }), error = el("p", { className: "error", role: "alert" });
  const formats = () => new Set(S.platforms.map((d) => options.platforms[d].format));
  const store = () => { try { localStorage.setItem(DRAFT, JSON.stringify(S)); } catch { /* no space: carry on without a draft */ } };
  let poll = 0, wait;
  function summary() {
    S.channel = channel.id; error.textContent = "";
    const f = formats(), n = f.size * S.languages.length, m = Math.floor(S.duration / 60), s = S.duration % 60;
    time.textContent = [m && `${m} min`, s && `${s} s`].filter(Boolean).join(" ");
    ceiling.textContent = dollars(S.limit);
    total.textContent = n ? `${n} ${n > 1 ? "videos" : "video"} to ${channel.name}: ${S.languages.length} ${S.languages.length > 1 ? "languages" : "language"}, ${listOf([f.has("16:9") && "landscape", f.has("9:16") && "portrait"].filter(Boolean))}` : "Choose at least one language and one platform.";
    const p = new Set([...(S.approve ?? GATES.map((x) => x[0])), ...group.alwaysApprove]).size;
    hint.textContent = `${p} ${p === 1 ? "stop" : "stops"}, up to ${dollars(S.limit)}`;
    const v = ++poll; clearTimeout(wait);
    // The script searches the web, which OpenRouter charges for even with a free model.
    const onRouter = (x) => S.providers[x].startsWith("openrouter"), freeModel = (x) => S.providers[x].endsWith(":free");
    const anyPaid = onRouter("script") || onRouter("voice") || ["scenes", "translation", "review"].some((x) => onRouter(x) && !freeModel(x));
    if (S.scenes === "video" && n) {
      cost.textContent = "Calculating the price…";
      wait = setTimeout(async () => {
        let t;
        try { const { usd } = await api("forecast", { video: S.providers.video, duration: S.duration, formats: f.size }); t = usd === null ? "This model doesn't say its price in advance." : `Scenes from ${dollars(usd)}.${usd > S.limit ? " Raise the spending limit to allow it." : ""}`; } catch (e) { t = e.message; }
        if (v === poll) cost.textContent = t;
      }, 400);
    } else if (S.scenes === "image" || anyPaid) cost.textContent = S.limit ? "The cost shows up after each use, up to the spending limit." : `${onRouter("script") && freeModel("script") ? "OpenRouter charges for the script's web search, even with a free model. " : ""}Raise the spending limit to allow paid use.`;
    else cost.textContent = "No charge per use. It counts toward your AI plan's limit.";
    store();
  }

  const create = el("button", { type: "button", className: "primary", onclick: () => busy(create, error, async () => {
    if (topic.value.trim().length < 3) refuse(topic, "Write what the video is about.");
    if (!S.languages.length) refuse(languageSlot.querySelector("input"), "Choose at least one language.");
    if (!S.platforms.length) refuse(platformSlot.querySelector("input"), "Choose at least one platform.");
    const { id } = await api("videos", { channel: channel.id, topic: topic.value.trim(), duration: S.duration, languages: S.languages, platforms: S.platforms, scenes: S.scenes, ...(S.style ? { style: S.style } : {}), providers: S.providers, approve: S.approve ?? GATES.map((x) => x[0]), limit_usd: S.limit });
    topic.value = S.topic = ""; store();
    location.hash = `video/${encodeURIComponent(id)}`;
  }) }, "Create video");

  const setup = el("div");
  screen.replaceChildren(el("h1", {}, "New video"), setup, el("div", { className: "card" },
    el("div", { className: "body" }, field("What is the video about?", topic), groupChoice, channelSlot, el("div", { className: "two" }, languageSlot, platformSlot), styleSlot, el("div", {}, scenes, reasons.map((x) => el("p", { className: "hint reason" }, x))), mediaSlot,
      el("div", {}, el("label", { className: "label", htmlFor: (duration.id = "duration") }, "Length: ", time), duration),
      el("details", {}, el("summary", {}, "AIs, approvals and spending ", hint), el("div", { className: "two" },
        el("div", {}, el("div", { className: "pair" }, who("script", "Script", "text"), who("scenes", "Animation", "text"), who("translation", "Translation", "text"), who("review", "Review and score", "text"), who("voice", "Voice", "voice")), missingList.map((x) => el("p", { className: "hint" }, x))),
        el("div", {}, approveSlot, el("label", { className: "label", htmlFor: (limit.id = "limit") }, "Spending limit: ", ceiling), limit)))),
    el("div", { className: "footer" }, el("div", {}, total, cost, error), create)));
  channels(); languages(); networks(); approve(); styles(); media(); summary(); setupCard(setup);
}

/** What this computer still lacks. It only takes space when something is missing. */
async function setupCard(slot) {
  const v = visit;
  let list; try { list = await api("setup"); } catch { return; }
  if (v !== visit) return;
  const missing = list.filter((x) => x.problem);
  if (!missing.length) return slot.replaceChildren();
  const again = el("button", { type: "button", onclick: async () => { again.disabled = true; again.textContent = "Checking…"; await reload(); await setupCard(slot); slot.querySelector("button")?.focus(); if (!slot.childElementCount) notify("All set. You can create videos."); } }, "Check again");
  slot.replaceChildren(el("section", { className: "card body setup" }, el("h2", {}, "Before your first video"), el("p", {}, `${list.length - missing.length} of ${list.length} ready. Install what is missing in the terminal, in the factory's folder:`),
    el("ul", {}, missing.map((x) => el("li", {}, el("strong", {}, x.name), el("p", {}, x.problem), x.command && el("code", {}, x.command), !x.command && x.link && el("a", { href: x.link, target: "_blank", rel: "noreferrer" }, "Download page")))),
    el("p", { className: "hint" }, "After installing a program, close the factory, open a new terminal and run npm start again."), el("div", {}, again)));
}

// ---------- Channels ----------
function channelsScreen() {
  const groups = activeOnes(), outside = options.groups.flatMap((g) => g.archived ? [{ kind: "groups", id: g.id, name: g.name, hint: "group and its channels" }] : g.channels.filter((c) => c.archived).map((c) => ({ kind: "channels", id: c.id, name: c.name, hint: `channel in ${g.name}` })));
  const archiveItem = async (kind, id, name, yes) => {
    try { await api(`${kind}/${encodeURIComponent(id)}/archive`, { archived: yes }); await reload(); channelsScreen(); notify(`${name} ${yes ? "was archived" : "was restored"}.`, yes ? () => archiveItem(kind, id, name, false) : null); }
    catch (e) { notify(e.message); }
  };
  screen.replaceChildren(
    el("div", { className: "row" }, el("div", {}, el("h1", {}, "Channels"), el("p", { className: "hint" }, "The group sets the style. Its channels follow it.")), el("button", { type: "button", className: "primary", onclick: () => groupDialog() }, "New group")),
    ...(groups.length ? groups.map((g) => {
      const dot = el("span", { className: "color", ariaHidden: "true" }); dot.style.background = g.colors[0] ?? "transparent";
      return el("section", { className: "card" },
        el("div", { className: "row group-top" }, el("div", {}, el("h2", {}, dot, g.name), el("p", { className: "hint" }, g.tone)), el("div", { className: "options" }, el("button", { type: "button", ariaLabel: `Add channel to ${g.name}`, onclick: () => channelDialog(g) }, "Add channel"), el("button", { type: "button", className: "quiet", ariaLabel: `Edit group ${g.name}`, onclick: () => groupDialog(g, archiveItem) }, "Edit"))),
        el("ul", { className: "channels" }, g.channels.length ? g.channels.map((c) => el("li", {}, el("div", {}, el("h3", {}, c.name), el("p", { className: "hint" }, `${c.languages.map(languageName).join(", ")} · ${c.platforms.map((d) => options.platforms[d]?.name ?? d).join(", ")}${c.style ? ` · ${styleOf(c.style)?.name ?? "own style"}` : c.tone || c.visual ? " · own style" : ""}`)), el("div", { className: "options" }, el("a", { className: "button", href: `#kit/${encodeURIComponent(c.id)}`, ariaLabel: `Launch kit for ${c.name}` }, "Launch kit"), el("a", { className: "button", href: `#accounts/${encodeURIComponent(c.id)}`, ariaLabel: `Publishing for ${c.name}` }, "Publishing"), el("button", { type: "button", className: "quiet", ariaLabel: `Edit channel ${c.name}`, onclick: () => channelDialog(g, c, archiveItem) }, "Edit")))) : el("li", {}, el("p", { className: "hint" }, "No channels yet."))));
    }) : [el("div", { className: "card body" }, el("p", {}, "Create the first group, such as Cooking or Technology, and put your channels in it."))]),
    ...(outside.length ? [el("details", {}, el("summary", {}, `Archived (${outside.length})`), el("ul", { className: "channels card" }, outside.map((x) => el("li", {}, el("div", {}, x.name, el("p", { className: "hint" }, x.hint)), el("button", { type: "button", ariaLabel: `Restore ${x.name}`, onclick: () => archiveItem(x.kind, x.id, x.name, false) }, "Restore")))))] : []),
  );
}

/** True while the open form has changes that weren't saved. */
let touched = false;
const canLeave = () => !dialog.open || !touched || confirm("Discard your changes?");
function openDialog(title, fields, saveForm, archive, redraw = channelsScreen) {
  touched = false;
  const error = el("p", { className: "error", role: "alert" }), button = el("button", { type: "submit", className: "primary" }, "Save");
  const closeDialog = () => { if (canLeave()) dialog.close(); };
  dialog.replaceChildren(el("form", { noValidate: true, oninput: () => { touched = true; }, onsubmit: (e) => { e.preventDefault(); busy(button, error, async () => { const text = await saveForm(); dialog.close(); await reload(); redraw(); notify(text); }); } },
    el("div", { className: "body" }, el("h2", { id: "dialog-title" }, title), fields, error),
    el("div", { className: "footer" }, archive ? el("div", {}, el("button", { type: "button", className: "quiet", onclick: () => { dialog.close(); archive(); } }, "Archive")) : el("div"), el("div", { className: "options" }, el("button", { type: "button", onclick: closeDialog }, "Cancel"), button))));
  dialog.oncancel = (e) => { e.preventDefault(); closeDialog(); };
  dialog.showModal();
  dialog.querySelector("input[type=text], textarea").focus();
}

/** Fills in the form from an idea. Nothing is saved until the person reviews it. */
function assistant(placeholder, name, group, fill, { route = "suggest", caption = "Your idea", help = "Optional. The AI suggests everything below, and you can change it.", max = 1000, body = { group } } = {}) {
  const idea = el("textarea", { rows: 2, maxLength: max, placeholder }), error = el("p", { className: "error", role: "alert" }), status = el("p", { className: "hint", role: "status" });
  const go = el("button", { type: "button", onclick: () => busy(go, error, async () => {
    if (idea.value.trim().length < 5) refuse(idea, "Describe your idea in a few words.");
    if (name.value.trim() && !confirm("Replace what is already filled in?")) return;
    status.textContent = "Thinking. This can take a minute.";
    try { fill(await api(route, { idea: idea.value, ...body })); status.textContent = "Filled in below. Review it, change what you want and save."; }
    catch (e) { status.textContent = ""; throw e; }
  }) }, "Fill in with AI");
  return el("div", { className: "assistant" }, field(caption, idea, help), el("div", {}, go), status, error);
}

function groupDialog(g, archiveItem) {
  const name = el("input", { type: "text", maxLength: 60, value: g?.name ?? "", placeholder: "Café" });
  const channels = el("textarea", { rows: 3, placeholder: "Quick recipes\nWorld kitchen" });
  const tone = el("input", { type: "text", maxLength: 300, value: g?.tone ?? "clear and direct" });
  const visual = el("textarea", { rows: 3, maxLength: 600, value: g?.visual ?? "flat shapes, strong colors and simple characters" });
  const rules = el("textarea", { rows: 4, value: g?.rules.join("\n") ?? "Cite the source of every fact" });
  const colors = (g?.colors.length ? g.colors : ["#FFC93C", "#5A46C8", "#FF6B57", "#16A394", "#1B1B3A"]).map((c, i) => el("input", { type: "color", value: c.toLowerCase(), ariaLabel: `Color ${i + 1}` }));
  const approve = checkboxes("Always require my approval for", GATES, g?.alwaysApprove ?? []);
  openDialog(g ? `Edit ${g.name}` : "New group", [
    !g && assistant("Quick recipes for people who live alone", name, "", (s) => {
      name.value = s.name; tone.value = s.tone; visual.value = s.visual; rules.value = s.rules.join("\n"); channels.value = s.channels.join("\n");
      colors.forEach((c, i) => { c.value = s.colors[i].toLowerCase(); }); approve.boxes.forEach((b) => { b.checked = s.alwaysApprove.includes(b.value); });
    }),
    field("Group name", name), !g && field("Channels in this group", channels, "One per line. They start in Portuguese and on YouTube; you can change that later."),
    field("Tone", tone), field("Visual", visual), el("fieldset", {}, el("legend", {}, "Colors"), el("div", { className: "colors" }, colors)), field("Rules", rules, "One per line. The AI follows them all."), approve,
  ], async () => {
    if (!name.value.trim()) refuse(name, "Fill in the group name.");
    const data = { name: name.value, tone: tone.value, visual: visual.value, colors: colors.map((c) => c.value.toUpperCase()), rules: rows(rules.value), alwaysApprove: approve.read() };
    if (g) { await api(`groups/${encodeURIComponent(g.id)}`, data); return `${name.value.trim()} was updated.`; }
    const list = rows(channels.value).map((n) => ({ name: n, languages: ["pt-BR"], platforms: ["youtube"] }));
    await api("groups", { ...data, channels: list });
    return `${name.value.trim()} was created with ${list.length} ${list.length === 1 ? "channel" : "channels"}.`;
  }, g && (() => archiveItem("groups", g.id, g.name, true)));
}

function channelDialog(g, c, archiveItem) {
  const name = el("input", { type: "text", maxLength: 60, value: c?.name ?? "", placeholder: "Quick recipes" });
  const group = el("select", {}, activeOnes().map((x) => el("option", { value: x.id, selected: x.id === g.id }, x.name)));
  const languages = choice("Usual languages", languageItems(), c?.languages ?? ["pt-BR"], { multiple: true }), networks = choice("Usual platforms", platformItems(), c?.platforms ?? ["youtube"], { multiple: true });
  const tone = el("input", { type: "text", maxLength: 300, value: c?.tone ?? "", placeholder: g.tone }), visual = el("textarea", { rows: 3, maxLength: 600, value: c?.visual ?? "", placeholder: g.visual }), rules = el("textarea", { rows: 3, value: c?.rules.join("\n") ?? "" });
  const usual = el("select", {}, el("option", { value: "" }, "Follow the group, or the look written below"), options.styles.filter((s) => !s.archived || s.id === c?.style).map((s) => el("option", { value: s.id, selected: s.id === c?.style }, s.name)));
  const character = el("textarea", { rows: 3, maxLength: 1000, value: c?.character ?? "", placeholder: "Lia, about 10 years old, short curly black hair, round glasses, yellow raincoat, red boots" });
  const style = el("details", { open: Boolean(c && (c.tone || c.visual || c.rules.length || c.style || c.character)) }, el("summary", {}, "Own style ", el("span", { className: "hint" }, "empty follows the group")), el("div", { className: "body" }, field("Usual style", usual, "Each video can use another one."), field("Character", character, "Optional. It is drawn once, and every animated scene uses the same drawing."), field("Tone", tone), field("Visual", visual, "Used when there is no usual style."), field("Extra rules", rules, "One per line. Added to the group's rules.")));
  openDialog(c ? `Edit ${c.name}` : `New channel in ${g.name}`, [
    !c && assistant("Only desserts, in under a minute", name, g.id, (s) => { name.value = s.name; tone.value = s.tone; visual.value = s.visual; rules.value = s.rules.join("\n"); style.open = Boolean(s.tone || s.visual || s.rules.length); }),
    field("Channel name", name), c && field("Group", group), languages, networks,
    style,
  ], async () => {
    if (!name.value.trim()) refuse(name, "Fill in the channel name.");
    // The language that was already the original stays first.
    const chosen = languages.read(), before = (c?.languages ?? []).filter((x) => chosen.includes(x));
    await api(c ? `channels/${encodeURIComponent(c.id)}` : "channels", { group: c ? group.value : g.id, name: name.value, languages: [...before, ...chosen.filter((x) => !before.includes(x))], platforms: networks.read(), tone: tone.value, visual: visual.value, rules: rows(rules.value), style: usual.value, character: character.value });
    return `${name.value.trim()} was ${c ? "updated" : "created"}.`;
  }, c && (() => archiveItem("channels", c.id, c.name, true)));
}

// ---------- Styles ----------
function stylesScreen() {
  const active = options.styles.filter((s) => !s.archived), outside = options.styles.filter((s) => s.archived), route = (s) => `styles/${encodeURIComponent(s.id)}`;
  const redraw = async () => { await reload(); stylesScreen(); };
  const archiveItem = async (s, yes) => {
    try { await api(`${route(s)}/archive`, { archived: yes }); await redraw(); notify(`${s.name} was ${yes ? "archived" : "restored"}.`, yes ? () => archiveItem(s, false) : null); } catch (e) { notify(e.message); }
  };
  const card = (s) => {
    const error = el("p", { className: "error", role: "alert" }, s.problem && !s.drawing ? `The example couldn't be drawn. ${s.problem}` : "");
    const draw = el("button", { type: "button", ariaLabel: `${s.example ? "Redraw" : "Draw"} the example of ${s.name}`, disabled: s.drawing, onclick: () => busy(draw, error, async () => { await api(`${route(s)}/example`, {}); await redraw(); notify("Drawing the example. It takes several minutes, and you can leave this page."); }) }, s.drawing ? "Drawing…" : s.example ? "Redraw example" : "Draw example");
    return el("li", { className: "card style" }, pictureOf(s) ? el("img", { className: "sample", src: pictureOf(s), alt: `Scene drawn in the style ${s.name}` }) : el("div", { className: "sample empty" }, el("p", { className: "hint" }, s.drawing ? "Drawing the example. It takes several minutes." : "No example yet")),
      el("div", { className: "body" }, el("div", {}, el("h2", {}, s.name), el("p", { className: "hint" }, s.visual), s.credit && el("p", { className: "hint" }, "Based on: ", /^https:\/\//.test(s.credit) ? el("a", { href: s.credit, target: "_blank", rel: "noreferrer" }, s.credit.replace(/^https:\/\//, "")) : s.credit)), error,
        el("div", { className: "options" }, draw, el("button", { type: "button", ariaLabel: `Duplicate ${s.name}`, onclick: () => styleDialog({ ...s, id: null, name: `${s.name} copy`.slice(0, 60) }) }, "Duplicate"), el("button", { type: "button", className: "quiet", ariaLabel: `Edit ${s.name}`, onclick: () => styleDialog(s, () => archiveItem(s, true)) }, "Edit"))));
  };
  screen.replaceChildren(
    el("div", { className: "row" }, el("div", {}, el("h1", {}, "Styles"), el("p", { className: "hint" }, "How the scenes are drawn. Choose one for a channel, or only for one video.")), el("button", { type: "button", className: "primary", onclick: () => styleDialog() }, "New style")),
    active.length ? el("ul", { className: "gallery" }, active.map(card)) : el("div", { className: "card body" }, el("p", {}, "No styles yet. Create one from an idea, a text or a GitHub link.")),
    ...(outside.length ? [el("details", {}, el("summary", {}, `Archived (${outside.length})`), el("ul", { className: "channels card" }, outside.map((s) => el("li", {}, el("div", {}, s.name), el("button", { type: "button", ariaLabel: `Restore ${s.name}`, onclick: () => archiveItem(s, false) }, "Restore")))))] : []));
  // An open form must not be redrawn under the person's hands.
  if (options.styles.some((s) => s.drawing)) { const wait = () => repeatLater(5000, async () => { if (dialog.open) return wait(); const before = JSON.stringify(options.styles); try { await reload(); } catch { return wait(); } if (JSON.stringify(options.styles) !== before) stylesScreen(); else wait(); }); wait(); }
}
function styleDialog(s, archive) {
  const known = s?.id, name = el("input", { type: "text", maxLength: 60, value: s?.name ?? "", placeholder: "90s anime" });
  const visual = el("textarea", { rows: 3, maxLength: 600, value: s?.visual ?? "", placeholder: "soft pencil lines, watercolor backgrounds and warm light" });
  const guide = el("textarea", { rows: 10, maxLength: 8000, value: s?.guide ?? "" });
  const ownColors = el("input", { type: "checkbox", checked: Boolean(s?.colors.length), onchange: () => { palette.hidden = !ownColors.checked; } });
  const inputs = (s?.colors.length ? s.colors : ["#FFC93C", "#5A46C8", "#FF6B57", "#16A394", "#1B1B3A"]).map((c, i) => el("input", { type: "color", value: c.toLowerCase(), ariaLabel: `Color ${i + 1}` }));
  const palette = el("div", { className: "colors", hidden: !ownColors.checked }, inputs);
  let credit = s?.credit ?? "";
  openDialog(known ? `Edit ${s.name}` : s ? "Duplicate style" : "New style", [
    !s && assistant("90s anime with soft colors", name, "", (x) => {
      name.value = x.name; visual.value = x.visual; guide.value = x.guide; credit = x.credit;
      ownColors.checked = x.colors.length > 0; palette.hidden = !x.colors.length; x.colors.forEach((c, i) => { inputs[i].value = c.toLowerCase(); });
    }, { route: "suggest-style", caption: "Idea, text or link", help: "Write an idea, paste the text of a style you found, or paste a GitHub link to one. The AI adapts it.", max: 60000, body: {} }),
    field("Name", name), field("Look", visual, "One or two sentences."), field("Drawing guide", guide, "Optional. Lines, light, characters and movement, one subject per paragraph."),
    el("fieldset", {}, el("legend", {}, "Colors"), el("label", { className: "check" }, ownColors, "This style has its own colors"), palette),
  ], async () => {
    if (!name.value.trim()) refuse(name, "Fill in the name.");
    if (!visual.value.trim()) refuse(visual, "Describe the look.");
    await api(known ? `styles/${encodeURIComponent(s.id)}` : "styles", { name: name.value, visual: visual.value, guide: guide.value, colors: ownColors.checked ? inputs.map((c) => c.value.toUpperCase()) : [], credit });
    return `${name.value.trim()} was ${known ? "updated" : "created"}.`;
  }, known && archive, stylesScreen);
}

// ---------- Publishing accounts ----------
const VISIBILITY = { private: "Private: only you", unlisted: "Unlisted: anyone with the link", public: "Public: everyone" };
async function accountsScreen(id) {
  const v0 = visit, route = `accounts/${encodeURIComponent(id)}`, c = await api(route);
  if (v0 !== visit) return;
  const redraw = async (text) => { await accountsScreen(id); if (v0 === visit) { notify(text); screen.focus(); } };
  const row = (p, name, a) => {
    const where = { platform: p.platform, language: a.language }, error = el("p", { className: "error", role: "alert" }), language = languageName(a.language);
    const connect = el("button", { type: "button", className: a.name ? "" : "primary", disabled: Boolean(p.missing), ariaLabel: `${a.name ? "Change" : "Connect"} the ${name} account for ${language}`, onclick: () => busy(connect, error, async () => { const { url } = await api(`${route}/connect`, where); location.href = url; }) }, a.name ? "Change account" : `Connect ${name}`);
    if (!a.name) return el("section", { className: "account" }, el("div", { className: "row" }, el("div", {}, el("h3", {}, language), el("p", { className: "hint" }, "Not connected")), connect), error);
    const kids = choice("Are these videos made for kids?", [{ value: "no", name: "No" }, { value: "yes", name: "Yes" }], a.kids === null ? [] : [a.kids ? "yes" : "no"]);
    const auto = el("select", {}, el("option", { value: "" }, "Wait for me to publish"), Object.entries(VISIBILITY).map(([k, t]) => el("option", { value: k, selected: k === a.auto }, `Publish as ${t[0].toLowerCase()}${t.slice(1)}`)));
    const saveIt = el("button", { type: "button", className: "primary", onclick: () => busy(saveIt, error, async () => {
      if (!kids.read().length) refuse(kids.querySelector("input"), "Choose yes or no. YouTube requires this answer.");
      await api(route, { ...where, kids: kids.read()[0] === "yes", auto: auto.value || null }); await redraw(`${language} was saved.`);
    }) }, "Save");
    const off = el("button", { type: "button", className: "quiet", ariaLabel: `Disconnect ${a.name}`, onclick: () => { if (confirm(`Disconnect ${a.name}? Published videos stay on ${name}.`)) busy(off, error, async () => { await api(`${route}/disconnect`, where); await redraw(`${a.name} was disconnected.`); }); } }, "Disconnect");
    return el("section", { className: "account" }, el("div", { className: "row" }, el("div", {}, el("h3", {}, language), el("p", { className: "hint" }, `Connected to ${a.name}`)), el("div", { className: "options" }, connect, off)),
      kids, field("When a video is approved", auto, "If you skip the publishing approval in a request, this happens without asking you."), error, el("div", {}, saveIt));
  };
  const byHand = Object.entries(options.platforms).filter(([k]) => !c.platforms.some((p) => p.platform === k)).map(([, d]) => d.name);
  screen.replaceChildren(el("div", {}, el("a", { className: "back", href: "#channels" }, "Back to channels"), el("h1", {}, `Publishing: ${c.name}`), el("p", { className: "hint" }, "Each language can go to its own account.")),
    ...(c.problem ? [el("p", { className: "error card body", role: "alert" }, c.problem)] : []),
    ...c.platforms.map((p) => { const name = options.platforms[p.platform].name; return el("section", { className: "card" }, el("h2", { className: "part" }, name), p.missing && el("p", { className: "account" }, `Needs setup: ${p.missing}. The steps are in the README, under "Publish on ${name}".`), p.accounts.map((a) => row(p, name, a))); }),
    el("section", { className: "card body" }, el("h2", {}, listOf(byHand)), el("p", {}, "Upload these by hand. Each finished video has the file, captions and texts ready to download.")));
}

// ---------- Launch kit ----------
const copyButton = (text, what, caption = "Copy") => el("button", { type: "button", ariaLabel: `${caption} ${what}`, onclick: async () => { try { await navigator.clipboard.writeText(text); notify(`Copied: ${what}.`); } catch { notify("Couldn't copy. Select the text and copy it."); } } }, caption);
const drawing = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
/** Turns the drawing into a PNG here in the browser, where an SVG image can't run code or open addresses. */
async function savePng(svg, name) {
  const img = new Image(); img.src = drawing(svg); await img.decode();
  const canvas = el("canvas", { width: img.naturalWidth, height: img.naturalHeight }); canvas.getContext("2d").drawImage(img, 0, 0);
  const url = URL.createObjectURL(await new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("Couldn't create the image."))), "image/png")));
  el("a", { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
async function kitScreen(id, language = "") {
  const v0 = visit, route = `kits/${encodeURIComponent(id)}`, d = await api(`${route}?language=${encodeURIComponent(language)}`);
  if (v0 !== visit) return;
  const k = d.kit, error = el("p", { className: "error", role: "alert" }), status = el("p", { className: "hint", role: "status" });
  const go = el("button", { type: "button", className: k ? "" : "primary", onclick: () => { if (!k || confirm("Create a new kit? The texts and images on this page will be replaced.")) make(); } }, k ? "Create another version" : "Create the kit");
  const make = () => busy(go, error, async () => {
    status.textContent = "Writing the texts and drawing the images. This can take a few minutes, and you can leave this page.";
    try { await api(route, { language: d.language }); } catch (e) { status.textContent = ""; throw e; }
    if (v0 !== visit) return;
    await kitScreen(id, d.language); notify("The kit is ready."); screen.focus();
  });
  const pick = d.languages.length > 1 && choice("Language", d.languages.map((l) => ({ value: l, name: languageName(l) })), [d.language], { changed: ([l]) => { location.hash = `kit/${encodeURIComponent(id)}/${l}`; } });
  const top = el("div", {}, el("a", { className: "back", href: "#channels" }, "Back to channels"), el("h1", {}, `Launch kit: ${d.name}`), el("p", { className: "hint" }, "You open the accounts. What to paste and upload is here."));
  const maker = el("section", { className: "card body" }, !k && el("p", {}, "Get names, handles, profile texts, a picture, a cover and ideas for the first videos, for YouTube, TikTok and Instagram."), pick, el("div", {}, go), status, error);
  const list = (items, what, at = "") => el("ul", { className: "copies" }, items.map((x) => el("li", {}, el("span", {}, at + x), copyButton(x, what))));
  const image = (svg, alt, cssClass, name, help) => { const problem = el("p", { className: "error", role: "alert" }), b = el("button", { type: "button", onclick: () => busy(b, problem, () => savePng(svg, name)) }, `Download ${alt.toLowerCase()}`); return el("div", { className: "fields" }, el("h3", {}, alt), el("img", { className: cssClass, src: drawing(svg), alt: `${alt} for ${d.name}` }), el("p", { className: "hint" }, help), el("div", {}, b), problem); };
  const platform = ([p, o]) => {
    const name = options.platforms[p].name, problem = el("p", { className: "error", role: "alert" });
    const step = (s) => { const c = el("input", { type: "checkbox", checked: k.done.includes(`${p}/${s.id}`), onchange: async () => { problem.textContent = ""; try { await api(`${route}/step`, { language: d.language, platform: p, step: s.id, done: c.checked }); } catch (e) { c.checked = !c.checked; problem.textContent = e.message; } } }); return el("li", {}, el("label", { className: "check" }, c, s.text), s.url && el("a", { href: s.url, target: "_blank", rel: "noreferrer", ariaLabel: `Open ${name} to create the account` }, `Open ${name}`)); };
    return el("section", { className: "card body" }, el("h2", {}, name), el("ul", { className: "steps-list" }, o.steps.map(step)), problem,
      el("div", { className: "fields" }, el("h3", {}, p === "youtube" ? "Description" : "Bio"), el("p", { className: "quote" }, k.bios[p]), el("div", {}, copyButton(k.bios[p], `${name} text`, "Copy text"))),
      p === "youtube" ? el("p", {}, "Channel created? ", el("a", { href: `#accounts/${encodeURIComponent(id)}` }, "Connect it to publish from here"), ".") : el("p", { className: "hint" }, "Videos are uploaded by hand here. Each finished video has its files ready to download."));
  };
  const start = (topic) => {
    const draft = saved();
    if (draft.topic?.trim() && draft.topic !== topic && !confirm("Replace the topic you were writing in New video?")) return;
    const { languages, platforms, ...rest } = draft;
    localStorage.setItem(DRAFT, JSON.stringify({ ...rest, topic, channel: id })); location.hash = "new";
  };
  screen.replaceChildren(top, ...(k ? [
    el("section", { className: "card body" }, el("h2", {}, "Name and handle"), el("div", { className: "two" }, el("div", {}, el("h3", {}, "Names"), list(k.names, "name")), el("div", {}, el("h3", {}, "Handles"), list(k.handles, "handle", "@"))), el("p", { className: "hint" }, "The platform tells you if a handle is taken when you open the account. Pick one that is free on all three.")),
    el("section", { className: "card body" }, el("h2", {}, "Images"), el("div", { className: "two" }, image(k.photo, "Picture", "photo", `${id}-picture.png`, "For the three platforms. They crop it to a circle."), image(k.cover, "Cover", "cover", `${id}-cover.png`, "Only for YouTube. Phones show just the middle."))),
    ...Object.entries(d.opening).map(platform),
    el("section", { className: "card body" }, el("h2", {}, "First videos"), el("ul", { className: "copies" }, k.ideas.map((x) => el("li", {}, el("span", {}, x), el("button", { type: "button", ariaLabel: `Create this video: ${x}`, onclick: () => start(x) }, "Create"))))),
  ] : []), maker);
  if (d.working) make();
}

// ---------- Videos ----------
const STEPS = { script: "Script", translation: "Translation", voice: "Narration", scenes: "Scenes", preview: "Preview", generate: "Final video", score: "Score", files: "Files" };
const ASKS = { script: "Check the script", preview: "Check the preview", score: "Check the final video" };
const CRITERIA = { hook: "Hook", clarity: "Clarity", visual: "Visual", pacing: "Pacing", originality: "Originality" };
const FORMAT = { "16:9": "landscape", "9:16": "portrait" };
const isWorking = (v) => v.active || v.queued;
/** Status in words. "stopped" is a video nobody is working on now, as after closing the terminal. */
function state(v) {
  if (v.status === "ready") return { kind: "good", text: "Ready" };
  if (v.status === "waiting") return { kind: "waiting", text: ASKS[v.step] ?? "Waiting for you" };
  if (v.active) return { kind: "", text: `Working: ${STEPS[v.step].toLowerCase()}` };
  if (v.queued) return { kind: "", text: "In line" };
  if (v.status === "error") return { kind: "bad", text: `Stopped at ${STEPS[v.step].toLowerCase()}` };
  return { kind: "bad", text: "Stopped" };
}
const badge = (v) => { const e = state(v); return el("span", { className: `badge ${e.kind}` }, e.text); };
const formatDate = (d) => new Date(d).toLocaleString("en-US", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
let visit = 0, nextPoll;
/** Repeats the query while the person is on this screen. */
function repeatLater(ms, fn) { const v = visit; clearTimeout(nextPoll); nextPoll = setTimeout(() => { if (v === visit) fn(); }, ms); }
const updateCount = (l) => { const n = l.filter((v) => v.status === "waiting").length; document.querySelector('nav a[href="#videos"]').textContent = n ? `Videos (${n})` : "Videos"; };

async function videosScreen() {
  const v0 = visit;
  let before = "";
  const draw = (list) => {
    const part = (title, l) => l.length ? el("section", { className: "card" }, el("h2", { className: "part" }, title), el("ul", { className: "channels" }, l.map((v) => el("li", { className: "linked" }, el("div", {}, el("h3", {}, el("a", { href: `#video/${encodeURIComponent(v.id)}` }, v.topic)), el("p", { className: "hint" }, `${v.channel} · ${formatDate(v.created)}`)), badge(v))))) : null;
    const wait = list.filter((v) => v.status === "waiting"), finished = list.filter((v) => v.status === "ready"), working = list.filter((v) => !wait.includes(v) && !finished.includes(v) && isWorking(v)), stopped = list.filter((v) => ![...wait, ...finished, ...working].includes(v));
    const focused = document.activeElement?.getAttribute("href");
    screen.replaceChildren(...[el("h1", {}, "Videos"), part("Waiting for you", wait), part("Stopped halfway", stopped), part("In progress", working), part("Ready", finished), list.length ? null : el("div", { className: "card body" }, el("p", {}, "Your videos show up here, from script to finished files."), el("div", {}, el("button", { type: "button", className: "primary", onclick: () => { location.hash = "new"; } }, "Create the first video")))].filter(Boolean));
    if (focused) screen.querySelector(`a[href="${CSS.escape(focused)}"]`)?.focus();
  };
  const refresh = async () => {
    const list = await api("videos"), now = JSON.stringify(list);
    if (v0 !== visit) return;
    updateCount(list);
    if (now !== before) { before = now; draw(list); }
    repeatLater(list.some(isWorking) ? 4000 : 20_000, () => refresh().catch((e) => { notify(e.message); repeatLater(10_000, refresh); }));
  };
  await refresh();
}

async function videoScreen(id) {
  const v0 = visit, route = `videos/${encodeURIComponent(id)}`, v = await api(route);
  const file = (...p) => `/api/${route}/files/${p.map(encodeURIComponent).join("/")}`;
  const read = async (...p) => { const r = await fetch(file(...p)); if (!r.ok) throw new Error("A file from this video wasn't found."); return r; };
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
    const onlyScript = v.step === "script", text = el("textarea", { rows: 3, maxLength: 4000, placeholder: onlyScript ? "Start with the question and remove the second scene" : "Make the number bigger and keep it on screen longer" });
    const where = el("select", {}, el("option", { value: "scenes" }, "All scenes"), script.scenes.map((c, i) => el("option", { value: `scenes:${c.id}` }, `Scene ${i + 1}: ${c.line.length > 50 ? `${c.line.slice(0, 50)}…` : c.line}`)), el("option", { value: "script" }, "The script (redoes everything after it)"));
    const send = button("Ask for a change", async () => {
      if (text.value.trim().length < 3) refuse(text, "Write what should change.");
      const [step, scene] = onlyScript ? ["script"] : where.value.split(":");
      await api(`${route}/redo`, { step, scene, correction: text.value.trim() });
    }, "Change requested.");
    return el("details", {}, el("summary", {}, "Ask for a change"), el("div", { className: "fields" }, !onlyScript && field("Where", where), field("What to change", text), el("div", {}, send)));
  }
  /** Publishing one version. Without a connected account, says where to connect. */
  function postView(x) {
    const name = options.platforms[x.platform].name, version = `${name}, ${languageName(x.language)}`;
    if (x.state === "sending") return el("p", { className: "post" }, el("span", { className: "badge" }, "Publishing"), " ", alive);
    const watch = x.url && el("a", { href: x.url, target: "_blank", rel: "noreferrer", ariaLabel: `Watch ${version}` }, `Watch on ${name}`);
    const send = (body, text, cssClass) => { const problem = el("p", { className: "error", role: "alert" }), b = el("button", { type: "button", className: cssClass, ariaLabel: `${text}: ${version}`, onclick: () => busy(b, problem, async () => { await api(`${route}/publish`, { platform: x.platform, language: x.language, ...body() }); if (v0 !== visit) return; await videoScreen(id); notify(`Publishing on ${name}.`); screen.focus(); }) }, text); return [b, problem]; };
    const form = (again) => {
      const who = el("select", {}, Object.entries(VISIBILITY).map(([k, t]) => el("option", { value: k }, t))), ai = el("input", { type: "checkbox", checked: x.looksReal });
      return el("details", {}, el("summary", { ariaLabel: `${again ? "Publish again" : "Publish"}: ${version}` }, again ? "Publish again" : `Publish on ${name}`), el("div", { className: "fields" }, el("p", { className: "hint" }, `Goes to ${x.account}.${again ? " This creates a second video; the first one stays there." : ""}`), field("Who can watch", who), el("label", { className: "check" }, ai, "Tell viewers it has AI scenes that look real"), el("div", {}, send(() => ({ visibility: who.value, ai: ai.checked, again }), "Publish now", "primary"))));
    };
    if (x.state === "done") return el("div", { className: "post" }, el("p", {}, el("span", { className: "badge good" }, `Published, ${x.visibility}`), " ", watch), x.detail && el("p", { className: "hint" }, x.detail), x.account && x.configured && form(true));
    const setup = (text) => el("p", { className: "post" }, el("a", { href: `#accounts/${encodeURIComponent(v.request.channel)}` }, text));
    const problem = x.state === "error" && el("p", { className: "error", role: "alert" }, x.detail);
    if (!x.account) return el("div", { className: "post" }, problem, setup(`Connect ${name} to publish from here`));
    if (!x.configured) return setup("Finish the account settings to publish from here");
    return el("div", { className: "post" }, watch, problem, x.started ? el("div", {}, send(() => ({}), "Try again", "primary")) : form(false));
  }
  const link = (u) => { try { return ["http:", "https:"].includes(new URL(u).protocol) ? el("a", { href: u, target: "_blank", rel: "noreferrer" }, u) : u; } catch { return u; } };
  const scriptView = () => el("div", { className: "fields" }, el("div", {}, el("h3", {}, script.title), el("p", { className: "hint" }, script.description)),
    el("ol", { className: "scenes" }, script.scenes.map((c) => el("li", {}, el("p", {}, c.line), Object.keys(c.screen).length > 0 && el("p", { className: "hint" }, `On screen: ${Object.values(c.screen).join(" · ")}`), el("details", {}, el("summary", {}, "What the scene will look like"), el("p", { className: "hint" }, c.visual))))),
    el("div", {}, el("h3", {}, "Sources"), script.sources.length ? el("ul", { className: "sources" }, script.sources.map((f) => el("li", {}, `${f.claim}: `, link(f.url)))) : el("p", { className: "error" }, "No sources. Check the facts before approving.")));
  const scoreView = () => { const n = v.scores.filter((x) => x.author !== "person").at(-1); if (!n) return null; const c = JSON.parse(n.criteria ?? "{}"); return el("div", {}, el("h3", {}, `Score from the AI reviewer: ${n.score.toLocaleString("en-US")}`), el("p", { className: "hint" }, Object.entries(c).map(([k, x]) => `${CRITERIA[k] ?? k} ${x}`).join(" · ")), n.comment && el("ul", { className: "sources" }, rows(n.comment).map((x) => el("li", {}, x)))); };
  const films = () => {
    if (did("generate")) return el("div", { className: "films" }, v.request.languages.flatMap((i) => formats.map((f) => film(`${languageName(i)}, ${FORMAT[f]}`, f, "generate", "final", `${i}-${f.replace(":", "x")}.mp4`))));
    if (did("preview")) return el("div", { className: "films" }, formats.map((f) => film(`Preview, ${FORMAT[f]}`, f, "preview", "preview", `${f.replace(":", "x")}.mp4`)));
    return null;
  };

  const parts = [], alive = el("p", { className: "hint" }, v.progress);
  if (waitingOnes) {
    const automatic = v.posts.filter((x) => x.auto && x.configured && !x.state), pre = v.forecast, name = { script: "Approve script", preview: "Approve preview", score: "Approve video" }[v.step];
    const after = { script: "Next, the narration and the scenes are made.", preview: `Next, ${v.request.languages.length * formats.length > 1 ? "the final videos are rendered" : "the final video is rendered"}.`, score: `Next, the files for each platform are prepared. ${automatic.length ? `Then it is published by itself: ${automatic.map((x) => `${options.platforms[x.platform].name} in ${languageName(x.language)}, ${x.auto}`).join("; ")}.` : "Nothing is published by itself."}` }[v.step];
    parts.push(el("section", { className: "card" }, el("div", { className: "body" }, el("h2", {}, ASKS[v.step]), v.step === "script" ? scriptView() : films(), v.step === "score" && scoreView(), changeForm(),
      pre?.paidCount > 0 && el("p", {}, `Paid scenes to generate: ${pre.paidCount}, about ${dollars(pre.usd)}${pre.unknown ? `, plus ${pre.unknown} with no price known in advance` : ""}. Your spending limit is ${dollars(v.request.limit_usd)}.`), error),
      el("div", { className: "footer fixed" }, el("p", { className: "hint" }, after), button(name, () => api(`${route}/approve`, { step: v.step }), "Approved.", "primary"))));
  } else if (ready) {
    const copy = (caption, text) => { const b = el("button", { type: "button", onclick: async () => { try { await navigator.clipboard.writeText(text); notify(`${caption} copied.`); } catch { notify("Couldn't copy. Download the text file."); } } }, `Copy ${caption.toLowerCase()}`); return b; };
    const score = el("input", { type: "range", min: 0, max: 100, step: 5, value: v.scores.filter((x) => x.author === "person").at(-1)?.score ?? 70, oninput: () => { value.textContent = score.value; } }), value = el("span", {}, score.value), comment = el("input", { type: "text", maxLength: 4000, placeholder: "The start was gripping, the ending ran long" });
    score.id = "score";
    parts.push(el("section", { className: "card body" }, el("h2", {}, "Finished videos"), films(), changeForm(), error),
      el("section", { className: "card" }, el("h2", { className: "part" }, "Files to publish"), el("ul", { className: "channels" }, texts.map((t) => { const posts = v.posts.filter((x) => x.platform === t.d && x.language === t.i), byHand = !posts.some((x) => x.configured || x.state === "done"), name = `${id}-${t.d}-${t.i}`; return el("li", {}, el("div", {}, el("h3", {}, `${options.platforms[t.d].name}, ${languageName(t.i)}`), el("p", {}, t.title), byHand && t.notices.map((x) => el("p", { className: "hint" }, x)), posts.map(postView)), el("div", { className: "options" }, el("a", { className: "button", href: file("publish", t.d, t.i, "video.mp4"), download: `${name}.mp4` }, "Download video"), el("a", { className: "button", href: file("publish", t.d, t.i, "captions.srt"), download: `${name}.srt` }, "Download captions"), copy("Title", t.title), copy("Description text", t.description))); }))),
      el("section", { className: "card body" }, el("h2", {}, "Scores"), scoreView(), el("div", {}, el("label", { className: "label", htmlFor: "score" }, "Your score: ", value), score), field("Comment", comment, "Optional. The score helps the factory learn what works on this channel."), el("div", {}, button("Save score", () => api(`${route}/score`, { score: Number(score.value), comment: comment.value }), "Score saved."))));
  } else if (isWorking(v)) {
    parts.push(el("section", { className: "card body" }, el("h2", {}, v.active ? `Working: ${STEPS[v.step].toLowerCase()}` : "In line"), el("p", {}, v.active ? "You can leave this page. The work continues while the factory is open in the terminal." : "Starts when the video ahead stops or finishes."), v.active && v.step === "scenes" && el("p", {}, "This is the longest step: the AI may take several minutes to draw each scene."), v.active && el("p", { className: "hint" }, `Started at ${new Date(v.steps.find((e) => e.step === v.step).changed).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`), alive));
  } else {
    const fail = v.steps.find((e) => e.step === v.step), noBudget = v.status === "error" && /in the limit/.test(fail.detail ?? "");
    const ceiling = el("input", { type: "number", min: 0, max: 1000, step: 1, value: Math.max(1, v.request.limit_usd) });
    parts.push(el("section", { className: "card body" }, el("h2", {}, v.status === "error" ? `Stopped at ${STEPS[v.step].toLowerCase()}` : "Stopped"), el("p", {}, v.status === "error" ? (fail.detail ?? "").replace(/ Raise it with: .*/, "") : "This video stopped halfway. What was already done is saved."), noBudget && field("New spending limit, in dollars", ceiling, "This is the total for this video, including what was already spent."), error,
      el("div", {}, button(noBudget ? "Change the limit and resume" : v.status === "error" ? "Try again" : "Resume", async () => { if (noBudget) await api(`${route}/limit`, { usd: Number(ceiling.value.replace(",", ".")) }); await api(`${route}/resume`, {}); }, "Resuming from where it stopped.", "primary"))));
  }

  const stateName = { done: "done", running: v.active ? "working" : "stopped", waiting: "waiting for you", error: "stopped", pending: "" };
  screen.replaceChildren(el("div", {}, el("a", { className: "back", href: "#videos" }, "Back to videos"), el("div", { className: "row" }, el("h1", {}, v.request.topic), badge(v)), el("p", { className: "hint" }, `${v.channel} · ${v.request.languages.map(languageName).join(", ")} · ${v.request.platforms.map((d) => options.platforms[d].name).join(", ")}${v.spent_usd || v.request.limit_usd ? ` · spent ${dollars(v.spent_usd)} of ${dollars(v.request.limit_usd)}` : ""}`)),
    el("ol", { className: "steps", ariaLabel: "Steps" }, v.steps.map((e) => el("li", { className: e.state }, STEPS[e.step], stateName[e.state] && el("small", {}, stateName[e.state])))), ...parts,
    ...(script && v.step !== "script" ? [el("details", { className: "card fold" }, el("summary", {}, "See the script"), scriptView())] : []));

  // While it works, only the progress changes; the whole page is redrawn when the step changes.
  const signature = (x) => [x.step, x.status, x.active, x.queued].join();
  const refresh = async () => {
    try {
      const n = await api(route);
      if (v0 !== visit) return;
      if (signature(n) !== signature(v)) { await videoScreen(id); if (n.status === "waiting" || n.status === "ready") notify(n.status === "ready" ? "The video is ready." : `${ASKS[n.step]}.`); return; }
      alive.textContent = n.progress ?? "";
    } catch (e) { if (v0 !== visit) return; alive.textContent = e.message; }
    repeatLater(3000, refresh);
  };
  if (isWorking(v)) repeatLater(3000, refresh);
  api("videos").then(updateCount, () => {});
}

// ---------- Theme ----------
const THEMES = { classic: ["Classic", "light-dark(#175a9c, #85b7eb)"], ocean: ["Ocean", "light-dark(#0b6477, #6fcbe0)"], forest: ["Forest", "light-dark(#2c6b2f, #8fd08f)"], sunset: ["Sunset", "light-dark(#a5401a, #f5a97f)"], grape: ["Grape", "light-dark(#6a3bb0, #c3a5f3)"], contrast: ["High contrast", "light-dark(#0033a0, #ffe14d)"] };
function appearancePanel() {
  const { theme, mode } = document.documentElement.dataset;
  const set = (change) => { try { localStorage.setItem(APPEARANCE, JSON.stringify({ ...document.documentElement.dataset, ...change })); applyAppearance(); } catch { Object.assign(document.documentElement.dataset, change); } };
  document.getElementById("appearance").replaceChildren(
    choice("Colors", Object.entries(THEMES).map(([value, [name, color]]) => ({ value, name, color })), [theme], { changed: ([v]) => set({ theme: v }) }),
    choice("Brightness", [{ value: "system", name: "Same as device" }, { value: "light", name: "Light" }, { value: "dark", name: "Dark" }], [mode], { changed: ([v]) => set({ mode: v }) }),
    el("p", { className: "hint" }, "Saved in this browser. It doesn't change your videos."));
}
appearancePanel();

// ---------- Navigation ----------
async function open(moveFocus = true) {
  const [which, id, extra] = (/^#(channels|styles|videos|video\/(.+)|accounts\/(.+)|kit\/(.+))$/.exec(location.hash)?.[1] ?? "new").split("/"), menu = { video: "videos", accounts: "channels", kit: "channels" }[which] ?? which, v = ++visit;
  document.querySelectorAll("nav a").forEach((a) => (a.hash === `#${menu}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  document.title = `${{ channels: "Channels", styles: "Styles", videos: "Videos", video: "Video", accounts: "Publishing", kit: "Launch kit", new: "New video" }[which]} · Video Factory`;
  if (dialog.open) dialog.close();
  notice.replaceChildren();
  try {
    await reload();
    if (v !== visit) return;
    if (which === "video") await videoScreen(decodeURIComponent(id)); else if (which === "accounts") await accountsScreen(decodeURIComponent(id)); else if (which === "kit") await kitScreen(decodeURIComponent(id), extra); else await { channels: channelsScreen, styles: stylesScreen, videos: videosScreen, new: newVideo }[which]();
    if (!menu.startsWith("video")) api("videos").then(updateCount, () => {});
  }
  catch (e) { screen.replaceChildren(el("p", { className: "error", role: "alert" }, e.message), el("div", {}, el("button", { type: "button", onclick: () => open() }, "Try again"))); }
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
