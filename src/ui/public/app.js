import { h, clear, announce } from "./dom.js";
import { onAuthRequired, setToken, meta } from "./api.js";
import { renderForm } from "./form.js";
import { renderHome, renderDemo, renderImport } from "./start.js";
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
  [/^(?:#\/?)?$/, "home", () => renderHome(main)],
  [/^#\/demo$/, "home", () => renderDemo(main)],
  [/^#\/import$/, "home", () => renderImport(main)],
  [/^#\/(?:advanced|new)(?:\?(.*))?$/, "advanced", (m) => renderForm(main, new URLSearchParams(m[1] || ""))],
  [/^#\/packages$/, "packages", () => renderPackages(main)],
  [/^#\/packages\/([^/?]+)$/, "packages", (m) => renderPackage(main, decodeURIComponent(m[1]))],
  [/^#\/runs$/, "runs", () => renderRuns(main)],
  [/^#\/runs\/([^/?]+)$/, "runs", (m) => renderRun(main, decodeURIComponent(m[1]))],
];

async function route() {
  if (typeof cleanup === "function") { cleanup(); cleanup = null; }
  const hash = location.hash || "#/";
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
  if (!matched) { clear(main); main.append(h("h1", null, "Page not found"), h("a", { href: "#/" }, "Home")); }
  announce(document.querySelector("main h1")?.textContent || "");
  main.focus({ preventScroll: true });
}

// Always-visible, short mode label (not part of #main, so it survives navigation). The long explanation is a disclosure.
meta().then((m) => {
  if (m.mode !== "demo") return;
  const more = h("div", { id: "mode-more", hidden: true, class: "mode-more" },
    h("p", null, "In Demo mode the Primary and Reviewer are simple deterministic programs (", h("code", null, "demo:rule-primary-v1"), ", ", h("code", null, "demo:rule-reviewer-v1"), "), not language models. Nothing is sent to external services and no API keys are used."),
    h("p", null, "The independent data checks and the final verdict rules are the real FEMIDA code. Results of real model runs are saved separately (docs/DEMO.md); they are not produced here."));
  const toggle = h("button", { type: "button", class: "link", "aria-expanded": "false", "aria-controls": "mode-more" }, "Details");
  toggle.addEventListener("click", () => { const open = more.hidden; more.hidden = !open; toggle.setAttribute("aria-expanded", String(open)); toggle.textContent = open ? "Hide" : "Details"; });
  const bar = h("div", { class: "mode-banner", role: "note", id: "mode-banner" },
    h("div", { class: "wrap" }, h("strong", null, "Demo mode"), " · demonstration algorithms, not LLMs ", toggle, more));
  document.querySelector(".site-header").after(bar);
}).catch(() => { /* auth dialog handles 401; banner is informational */ });

window.addEventListener("hashchange", route);
route();
