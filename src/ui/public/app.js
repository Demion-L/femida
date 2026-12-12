import { h, clear, announce } from "./dom.js";
import { onAuthRequired, setToken } from "./api.js";
import { renderForm } from "./form.js";
import { renderPackages, renderPackage } from "./packages.js";
import { renderRun, renderRuns } from "./runs.js";

const main = document.getElementById("main");
let cleanup = null;

// ── auth dialog: shown only when the server answers 401 ──
let pending = null;
onAuthRequired(() => {
  if (pending) return pending;
  pending = new Promise((resolve) => {
    const dlg = document.getElementById("auth-dialog");
    clear(dlg);
    const input = h("input", { type: "password", id: "auth-token", autocomplete: "off", required: true });
    const form = h("form", { method: "dialog" },
      h("h2", { id: "auth-title" }, "Требуется токен доступа"),
      h("p", { class: "hint" }, "Сервер защищён bearer-токеном. Токен хранится только в sessionStorage этой вкладки."),
      h("div", { class: "field" }, h("label", { for: "auth-token" }, "API-токен"), input),
      h("div", { class: "btns" }, h("button", { class: "primary", type: "submit" }, "Продолжить")));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      setToken(input.value.trim());
      dlg.close();
      pending = null;
      resolve();
    });
    dlg.append(form);
    dlg.addEventListener("cancel", (e) => e.preventDefault());
    dlg.showModal();
    input.focus();
  });
  return pending;
});

const routes = [
  [/^#\/new(?:\?(.*))?$/, "new", (m) => renderForm(main, new URLSearchParams(m[1] || ""))],
  [/^#\/packages$/, "packages", () => renderPackages(main)],
  [/^#\/packages\/([^/?]+)$/, "packages", (m) => renderPackage(main, decodeURIComponent(m[1]))],
  [/^#\/runs$/, "runs", () => renderRuns(main)],
  [/^#\/runs\/([^/?]+)$/, "runs", (m) => renderRun(main, decodeURIComponent(m[1]))],
];

async function route() {
  if (typeof cleanup === "function") { cleanup(); cleanup = null; }
  const hash = location.hash || "#/new";
  let matched = false;
  for (const [re, name, fn] of routes) {
    const m = re.exec(hash);
    if (!m) continue;
    matched = true;
    for (const a of document.querySelectorAll("#nav a")) {
      if (a.dataset.route === name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    }
    clear(main);
    try { cleanup = (await fn(m)) || null; }
    catch (e) { main.append(h("div", { class: "alert error", role: "alert" }, `Ошибка: ${e && e.message ? e.message : e}`)); }
    break;
  }
  if (!matched) { clear(main); main.append(h("h1", null, "Страница не найдена"), h("a", { href: "#/new" }, "На главную")); }
  announce(document.querySelector("main h1")?.textContent || "");
  main.focus({ preventScroll: true });
}

window.addEventListener("hashchange", route);
route();
