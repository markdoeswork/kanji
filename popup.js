const DEBUG_KEY = "kanjiLinkerDebug";
const ENABLED_KEY = "kanjiLinkerEnabled";

const debugToggle = document.getElementById("debug-toggle");
const enabledToggle = document.getElementById("enabled-toggle");

chrome.storage.local.get({ [DEBUG_KEY]: false, [ENABLED_KEY]: true }, (res) => {
  debugToggle.checked = !!res[DEBUG_KEY];
  enabledToggle.checked = res[ENABLED_KEY] !== false;
});

debugToggle.addEventListener("change", () => {
  chrome.storage.local.set({ [DEBUG_KEY]: debugToggle.checked });
});

enabledToggle.addEventListener("change", () => {
  chrome.storage.local.set({ [ENABLED_KEY]: enabledToggle.checked });
});
