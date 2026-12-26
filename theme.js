(() => {
  const root = document.documentElement;
  const dialog = document.getElementById("settingsDialog");
  const openButton = document.getElementById("settingsButton");
  const closeButton = document.getElementById("settingsClose");
  const status = document.getElementById("themeStatus");
  const radios = [...document.querySelectorAll('input[name="siteTheme"]')];
  const allowed = new Set(["forest", "ocean", "midnight", "light"]);
  function applyTheme(theme, save = true) {
    const selected = allowed.has(theme) ? theme : "forest";
    root.dataset.theme = selected;
    radios.forEach(radio => { radio.checked = radio.value === selected; });
    if (save) {
      try { localStorage.setItem("videoland_theme", selected); } catch {}
    }
    if (status) status.textContent = selected[0].toUpperCase() + selected.slice(1) + " theme is active.";
  }
  let saved = "forest";
  try { saved = localStorage.getItem("videoland_theme") || "forest"; } catch {}
  applyTheme(saved, false);
  openButton?.addEventListener("click", () => {
    applyTheme(root.dataset.theme || "forest", false);
    dialog?.showModal();
  });
  closeButton?.addEventListener("click", () => dialog?.close());
  radios.forEach(radio => radio.addEventListener("change", () => {
    if (radio.checked) applyTheme(radio.value);
  }));
})();