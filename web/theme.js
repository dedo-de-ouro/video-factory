// Runs before the page is drawn, so the chosen theme doesn't flash.
const APPEARANCE = "factory-appearance", THEMES_NOW = ["cupertino", "midnight", "aurora", "iris", "blush", "sunrise", "mint", "sand", "mono", "contrast"];
function appearance() { try { return JSON.parse(localStorage.getItem(APPEARANCE)) ?? {}; } catch { return {}; } }
function applyAppearance() { let { theme, mode = "system" } = appearance(); if (!THEMES_NOW.includes(theme)) theme = "cupertino"; /* also for a theme that is gone */ Object.assign(document.documentElement.dataset, { theme, mode }); }
applyAppearance();
addEventListener("storage", (e) => { if (e.key === APPEARANCE) applyAppearance(); });
