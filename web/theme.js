// Runs before the page is drawn, so the chosen theme doesn't flash.
const APPEARANCE = "factory-appearance";
function appearance() { try { return JSON.parse(localStorage.getItem(APPEARANCE)) ?? {}; } catch { return {}; } }
function applyAppearance() { const { theme = "classic", mode = "system" } = appearance(); Object.assign(document.documentElement.dataset, { theme, mode }); }
applyAppearance();
addEventListener("storage", (e) => { if (e.key === APPEARANCE) applyAppearance(); });
