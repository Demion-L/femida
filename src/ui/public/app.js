import { h, clear, announce } from "./dom.js";
import { onAuthRequired, setToken, meta } from "./api.js";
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
      h("h2", { id: "auth-title" }, "Access token required"),
      h("p", { class: "hint" }, "The server is protected by a bearer token. The token is kept only in this tab's sessionStorage."),
      h("div", { class: "field" }, h("label", { for: "auth-token" }, "API token"), input),
      h("div", { class: "btns" }, h("button", { class: "primary", type: "submit" }, "Continue")));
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
    catch (e) { main.append(h("div", { class: "alert error", role: "alert" }, `Error: ${e && e.message ? e.message : e}`)); }
    break;
  }
  if (!matched) { clear(main); main.append(h("h1", null, "Page not found"), h("a", { href: "#/new" }, "Home")); }
  announce(document.querySelector("main h1")?.textContent || "");
  main.focus({ preventScroll: true });
}

// Always-visible mode banner (not part of #main, so it survives navigation). Demo evaluators must never be mistaken for LLMs.
meta().then((m) => {
  if (m.mode !== "demo") return;
  const bar = h("div", { class: "notice warn", role: "note", id: "mode-banner", style: "margin:0;border-radius:0;text-align:center" },
    h("strong", null, "DEMO MODE"), " — the Primary and Reviewer here are deterministic rule engines (", h("code", null, "demo:rule-*"), "), not LLMs. Real-model results are saved separately: see docs/DEMO.md.");
  document.querySelector(".site-header").after(bar);
}).catch(() => { /* auth dialog handles 401; banner is informational */ });

window.addEventListener("hashchange", route);
route();
