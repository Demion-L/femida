import { h, badge, kv, table, errorBox } from "./dom.js";
import { api, meta } from "./api.js";

const short = (s, n = 80) => (String(s).length > n ? String(s).slice(0, n) + "…" : String(s));
const when = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? String(iso) : d.toLocaleString("en-US"); };
const link = (hash, label) => h("a", { href: hash }, label);

export async function renderPackages(main) {
  main.append(h("h1", null, "Evaluation packages"));
  const list = await api("GET", "/api/packages");
  if (!list.length) { main.append(h("p", { class: "empty" }, "No packages yet. "), link("#/", "Start from the home screen")); return; }
  list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  main.append(table(["Package", "Task", "Created", "Revision", "Checksum"],
    list.map((p) => [link(`#/packages/${encodeURIComponent(p.packageId)}`, p.packageId), short(p.task), when(p.createdAt),
      p.previousPackageId ? link(`#/packages/${encodeURIComponent(p.previousPackageId)}`, `← ${p.previousPackageId}`) : "—",
      h("code", null, p.checksum.slice(0, 12))], ), "Package list"));
}

export async function renderPackage(main, id) {
  const [p, runs, m] = await Promise.all([api("GET", `/api/packages/${encodeURIComponent(id)}`), api("GET", `/api/runs?packageId=${encodeURIComponent(id)}`), meta()]);
  const c = p.content;
  main.append(h("h1", null, `Package ${p.packageId}`));
  main.append(h("div", { class: "card" }, kv([
    ["Checksum (sha256)", h("code", null, p.checksum)], ["Created", when(p.createdAt)], ["Mode", badge(c.mode)],
    ["Package revision", p.previousPackageId ? link(`#/packages/${encodeURIComponent(p.previousPackageId)}`, p.previousPackageId) : "— (first version)"],
    ["Task", c.task], ["Expected outcome", c.expectedOutcome],
    ["Verification", c.verification ? `${c.verification.scenario}, environment ${c.verification.environment}` : "not requested"]])));

  // start run
  const err = h("div", { "aria-live": "assertive" });
  const pp = h("input", { type: "text", id: "cfg-pp", placeholder: "default" }), pm = h("input", { type: "text", id: "cfg-pm", placeholder: "default" });
  const rp = h("input", { type: "text", id: "cfg-rp", placeholder: "default" }), rm = h("input", { type: "text", id: "cfg-rm", placeholder: "default" });
  const defaults = m.defaultModels;
  const start = h("button", { class: "primary", type: "button" }, "Start evaluation");
  start.addEventListener("click", async () => {
    err.replaceChildren();
    start.disabled = true;
    try {
      const body = {};
      const vals = [pp, pm, rp, rm].map((i) => i.value.trim());
      if (vals.some(Boolean)) {
        if (!vals.every(Boolean)) throw new Error("For a custom configuration, fill in all four fields (provider and model for Primary and Reviewer).");
        body.config = { primary: { provider: vals[0], model: vals[1] }, reviewer: { provider: vals[2], model: vals[3] } };
      }
      const run = await api("POST", `/api/packages/${encodeURIComponent(id)}/runs`, body, { "Idempotency-Key": crypto.randomUUID() });
      location.hash = `#/runs/${encodeURIComponent(run.runId)}`;
    } catch (e) { err.append(errorBox("Could not start the evaluation", [e.message])); }
    finally { start.disabled = false; }
  });
  const lab = (t, i) => h("div", { class: "field" }, h("label", { for: i.id }, t), i);
  main.append(h("h2", null, "Run"),
    h("details", null, h("summary", null, "Models (optional)"),
      h("p", { class: "hint" }, defaults ? "Empty fields use the server defaults." : "Empty fields use the server configuration. Reviewer needs a different model than Primary."),
      h("div", { class: "grid" }, lab("Primary: provider", pp), lab("Primary: model", pm), lab("Reviewer: provider", rp), lab("Reviewer: model", rm))),
    err,
    h("div", { class: "btns" }, start, h("a", { class: "btn", href: `#/advanced?revise=${encodeURIComponent(id)}` }, "Create revision")));

  main.append(h("h2", null, "Criteria"));
  main.append(table(["Id", "Title", "Category", "Mandatory", "Applicable"],
    c.criteria.map((x) => [x.id, x.title, x.category, x.mandatory ? "yes" : "no", x.applicable ? "yes" : `no: ${x.notApplicableReason || ""}`]), "Package criteria"));
  main.append(h("h2", null, "Runs of this package"));
  main.append(runsTable(runs));
}

export function runsTable(runs) {
  if (!runs.length) return h("p", { class: "empty" }, "No runs.");
  runs = [...runs].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return table(["Run", "Package", "State", "Result", "Created"],
    runs.map((r) => [link(`#/runs/${encodeURIComponent(r.runId)}`, r.runId), link(`#/packages/${encodeURIComponent(r.packageId)}`, r.packageId),
      badge(r.state), r.report ? badge(r.report.overall) : r.error ? h("span", null, "technical error: ", h("code", null, r.error.code)) : "—", when(r.createdAt)]), "Runs");
}
