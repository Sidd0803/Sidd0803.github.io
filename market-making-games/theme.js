// Light / dark toggle shared by every page. Same storage key as game 1,
// so the choice carries across the whole site.
(function () {
  const btn = document.getElementById("theme-btn");
  if (!btn) return;
  btn.addEventListener("click", () => {
    const root = document.documentElement;
    const current = root.dataset.theme ||
      (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = current === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try { localStorage.setItem("mm-theme", next); } catch (e) {}
  });
})();
