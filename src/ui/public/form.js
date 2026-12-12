import { h, clear, errorBox, announce } from "./dom.js";
import { api, meta, ApiError } from "./api.js";

const LABELS = {
  agent_report: "The agent's own report", human: "Human", third_party: "Third party", tool_output: "Tool output", unspecified: "Unspecified",
  source_data: "Source data", cleaned_result: "Cleaned result", aggregates: "Aggregates", rejected_report: "Report of rejected rows", other: "Other",
};

let seq = 0;
const uid = () => `f${++seq}`;

function field(label, control, hint) {
  const id = uid();
  control.id = id;
  return h("div", { class: "field" }, h("label", { for: id }, label), control, hint ? h("p", { class: "hint" }, hint) : null);
}
function textInput(name, value, extra) { const i = h("input", { type: "text", "data-f": name, ...(extra || {}) }); i.value = value ?? ""; return i; }
function area(name, value, cls) { const t = h("textarea", { "data-f": name, class: cls || "" }); t.value = value ?? ""; return t; }
function select(name, options, value) {
  const s = h("select", { "data-f": name }, options.map(([v, l]) => h("option", { value: v }, l)));
  s.value = value ?? options[0][0];
  return s;
}
function checkbox(name, label, checked) {
  const i = h("input", { type: "checkbox", "data-f": name });
  i.checked = !!checked;
  const id = uid(); i.id = id;
  return h("div", { class: "check" }, i, h("label", { for: id }, label));
}

function listSection(title, hint, addLabel, makeRow, initial) {
  const container = h("div", { "data-list": "1" });
  const add = (v) => {
    const row = makeRow(v, container);
    container.append(row);
    return row;
  };
  (initial || []).forEach(add);
  const fs = h("fieldset", null, h("legend", null, title), hint ? h("p", { class: "hint" }, hint) : null, container,
    h("button", { type: "button", onclick: () => { const r = add(); r.querySelector("input,textarea,select")?.focus(); } }, `+ ${addLabel}`));
  return { fs, container, add, reset: (items) => { clear(container); (items || []).forEach(add); } };
}

function rowShell(title, container, body) {
  const row = h("div", { class: "row" });
  const remove = h("button", { type: "button", class: "danger", "aria-label": `Remove: ${title}`, onclick: () => { row.remove(); announce("Item removed"); } }, "Remove");
  row.append(h("div", { class: "row-head" }, h("span", null, title), remove), body);
  return row;
}

const val = (row, name) => row.querySelector(`[data-f="${name}"]`);
const text = (row, name) => (val(row, name)?.value ?? "").trim();
const rows = (list) => [...list.container.children];

export async function renderForm(main, params) {
  const m = await meta();
  const reviseId = params.get("revise");
  const checkIds = m.checkIds, categories = m.categories;

  main.append(h("nav", { class: "crumbs", "aria-label": "Page navigation" }, h("a", { class: "navbtn", href: "#/" }, "← Back to start")), h("h1", null, reviseId ? "Advanced setup: package revision" : "Advanced setup"));
  const errorSlot = h("div", { "aria-live": "assertive" });
  const form = h("form", { novalidate: true, "aria-describedby": "form-intro" });
  main.append(h("p", { id: "form-intro", class: "hint" }, "Manual package setup for special cases. To try FEMIDA quickly, go back and use Run demo. FEMIDA verifies the result independently and does not execute submitted code."), errorSlot, form);

  // ── basics ──
  const task = area("task"), expected = area("expectedOutcome"), subject = area("subject");
  const mode = select("mode", [["post_execution", "post_execution — evaluate the actual result"], ["pre_execution", "pre_execution — evaluate the plan before execution"]]);
  const modeHint = h("p", { class: "hint" }, "");
  const syncMode = () => { modeHint.textContent = mode.value === "pre_execution" ? "The result cannot be confirmed before execution: a Verified Outcome criterion cannot get pass." : "The result already exists; the FEMIDA verifier can check it independently."; };
  mode.addEventListener("change", syncMode); syncMode();
  form.append(h("fieldset", null, h("legend", null, "Basics"),
    field("Task", task), field("Expected outcome", expected),
    field("Evaluation mode", mode, null), modeHint,
    field("Subject of evaluation (the plan or a description of the actual result)", subject)));

  // ── criteria ──
  const criteria = listSection("Criteria", "Applicability of a criterion is decided by a human. If a criterion is not applicable, give a reason.", "Add criterion", (c, container) => {
    c = c || { id: `c${container.children.length + 1}`, title: "", description: "", category: categories[0], mandatory: true, applicable: true, linkedChecks: [] };
    const reason = textInput("notApplicableReason", c.notApplicableReason);
    const reasonField = field("Reason not applicable (required)", reason);
    const appl = checkbox("applicable", "Applicable", c.applicable);
    const sync = () => { reasonField.hidden = val(appl, "applicable").checked; };
    val(appl, "applicable").addEventListener("change", sync);
    const links = h("div", { role: "group", "aria-label": "Linked verifier checks" },
      checkIds.map((id) => { const cb = checkbox(`link:${id}`, id, (c.linkedChecks || []).includes(id)); return cb; }));
    const body = h("div", null,
      h("div", { class: "grid" }, field("Identifier", textInput("id", c.id)), field("Title", textInput("title", c.title)),
        field("Category", select("category", categories.map((x) => [x, x]), c.category))),
      field("Description", area("description", c.description)),
      h("div", { class: "grid" }, checkbox("mandatory", "Mandatory (affects the final verdict)", c.mandatory), appl), reasonField,
      h("div", { class: "field" }, h("span", { class: "lbl" }, "Linked FEMIDA checks (optional)"), links));
    const row = rowShell(c.title || "Criterion", container, body);
    sync();
    return row;
  }, [undefined]);
  form.append(criteria.fs);

  // ── artifacts ──
  const artifacts = listSection("Artifacts", "Files are read in the browser as text (UTF-8) and sent as part of the package. Maximum 5 MiB per artifact.", "Add artifact", (a, container) => {
    a = a || { id: `a${container.children.length + 1}`, name: "", role: "source_data", format: "csv", content: "" };
    const content = area("content", a.content, "code");
    const fileInput = h("input", { type: "file", "aria-label": "Upload a file with the artifact content" });
    fileInput.addEventListener("change", async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      if (f.size > 5 * 1024 * 1024) { announce("File is larger than 5 MiB"); fileInput.value = ""; fileInput.setCustomValidity("File is larger than 5 MiB"); fileInput.reportValidity(); return; }
      fileInput.setCustomValidity("");
      content.value = await f.text();
      const row = fileInput.closest(".row");
      if (!text(row, "name")) val(row, "name").value = f.name;
      const ext = f.name.split(".").pop().toLowerCase();
      if (["csv", "json"].includes(ext)) val(row, "format").value = ext;
      announce(`File ${f.name} uploaded`);
    });
    return rowShell(a.name || "Artifact", container, h("div", null,
      h("div", { class: "grid" }, field("Identifier", textInput("id", a.id)), field("Name", textInput("name", a.name)),
        field("Role", select("role", Object.keys(LABELS).filter((k) => m.artifactRoles.includes(k)).map((k) => [k, `${LABELS[k]} (${k})`]), a.role)),
        field("Format", select("format", [["csv", "csv"], ["json", "json"], ["text", "text"]], a.format))),
      h("div", { class: "field" }, h("span", { class: "lbl" }, "File"), fileInput),
      field("Content (paste or upload a file)", content)));
  }, []);
  form.append(artifacts.fs);

  // ── claims ──
  const claims = listSection("Claims", "What the agent claimed. These are not evidence.", "Add claim", (c, container) => {
    c = c || { id: `cl${container.children.length + 1}`, text: "", evidenceRefs: [] };
    return rowShell(c.id, container, h("div", null,
      h("div", { class: "grid" }, field("Identifier", textInput("id", c.id)),
        field("Evidence references (ids, comma-separated)", textInput("evidenceRefs", (c.evidenceRefs || []).join(", ")))),
      field("Text", area("text", c.text))));
  }, []);
  form.append(claims.fs);

  // ── evidence ──
  const evidence = listSection("Evidence", "\"Claimed origin\" is only your own statement. It does NOT prove independence: FEMIDA treats such evidence as unconfirmed. Only the output of the FEMIDA verifier counts as confirmed.", "Add evidence", (e, container) => {
    e = e || { id: `ev${container.children.length + 1}`, description: "", claimedOrigin: "unspecified" };
    return rowShell(e.id, container, h("div", null,
      h("div", { class: "grid" }, field("Identifier", textInput("id", e.id)),
        field("Claimed origin (does not prove independence)", select("claimedOrigin", m.claimedOrigins.map((k) => [k, `${LABELS[k]} (${k})`]), e.claimedOrigin)),
        field("Artifact (id, optional)", textInput("artifactId", e.artifactId))),
      field("Description", area("description", e.description)),
      field("Content (optional)", area("content", e.content, "code"))));
  }, []);
  form.append(evidence.fs);

  // ── limitations ──
  const limits = area("limitations");
  form.append(h("fieldset", null, h("legend", null, "Limitations"), field("Known limitations (one per line)", limits)));

  // ── verification ──
  const vOn = checkbox("vOn", "Run the independent FEMIDA verifier (scenario orders_cleanup_v1)", false);
  const vBody = h("div", { hidden: true },
    h("div", { class: "grid" },
      field("Source data artifact (id)", textInput("sourceArtifactId")),
      field("Cleaned result artifact (id)", textInput("cleanedArtifactId")),
      field("Aggregates artifact (id, optional)", textInput("aggregatesArtifactId")),
      field("Rejected-rows report artifact (id, optional)", textInput("rejectedArtifactId"))),
    field("Execution environment", select("environment", [["local", "local — local process"], ["sandcovery", "sandcovery — isolated environment"]], "local")),
    h("p", { class: "notice warn" }, "Honest warning: the local environment is trusted FEMIDA logic in a child process, NOT a sandbox. Code from the package is not executed in any mode. If sandcovery is unavailable, the run ends with an error and does not switch to local."));
  val(vOn, "vOn").addEventListener("change", () => { vBody.hidden = !val(vOn, "vOn").checked; });
  form.append(h("fieldset", null, h("legend", null, "Verification request"), vOn, vBody));

  // ── actions ──
  const status = h("span", { class: "hint", role: "status" });
  const submit = h("button", { type: "submit", class: "primary" }, reviseId ? "Save revision" : "Save package");
  // After saving, the package page offers Start evaluation (unchanged path).
  const sampleSel = select("sample", [["correct","Sample: correct result"],["lossy","Defect: orders lost"],["dup_kept","Defect: duplicates kept"],["id_collapsed","Defect: records with the same ID collapsed"],["bad_totals","Defect: wrong totals"],["unreported_rejects","Defect: rejected rows not reported"],["invented","Defect: records invented"],["insufficient","Insufficient: no artifacts"],["plan","Plan evaluation (pre_execution)"]], "correct");
  sampleSel.setAttribute("aria-label", "Sample variant");
  const importInput = h("input", { type: "file", accept: "application/json,.json", "aria-label": "Import package from JSON", hidden: true });
  // Sample / import controls go to the TOP of the form (they were at the very bottom, far from where a demo starts).
  form.prepend(h("div", { class: "btns", role: "group", "aria-label": "Start from a sample or import" },
    sampleSel, h("button", { type: "button", id: "load-sample", onclick: loadSample }, "Load sample"),
    h("button", { type: "button", onclick: () => importInput.click() }, "Import JSON"), importInput,
    h("button", { type: "button", onclick: exportJson }, "Export JSON")));
  form.append(h("div", { class: "btns" }, submit, status));

  let previousPackageId = reviseId || undefined;

  function collect() {
    const p = { task: task.value.trim(), expectedOutcome: expected.value.trim(), mode: mode.value, subject: subject.value.trim() };
    p.criteria = rows(criteria).map((r) => {
      const c = { id: text(r, "id"), title: text(r, "title"), description: text(r, "description"), category: text(r, "category"),
        mandatory: val(r, "mandatory").checked, applicable: val(r, "applicable").checked };
      if (!c.applicable) c.notApplicableReason = text(r, "notApplicableReason");
      const linked = checkIds.filter((id) => val(r, `link:${id}`).checked);
      if (linked.length) c.linkedChecks = linked;
      return c;
    });
    p.artifacts = rows(artifacts).map((r) => ({ id: text(r, "id"), name: text(r, "name"), role: text(r, "role"), format: text(r, "format"), content: val(r, "content").value }));
    p.claims = rows(claims).map((r) => ({ id: text(r, "id"), text: text(r, "text"),
      evidenceRefs: text(r, "evidenceRefs").split(",").map((s) => s.trim()).filter(Boolean) }));
    p.evidence = rows(evidence).map((r) => {
      const e = { id: text(r, "id"), description: text(r, "description"), claimedOrigin: text(r, "claimedOrigin") };
      if (text(r, "artifactId")) e.artifactId = text(r, "artifactId");
      if (val(r, "content").value) e.content = val(r, "content").value;
      return e;
    });
    p.limitations = limits.value.split("\n").map((s) => s.trim()).filter(Boolean);
    if (val(vOn, "vOn").checked) {
      const v = { scenario: "orders_cleanup_v1", sourceArtifactId: text(vBody, "sourceArtifactId"), cleanedArtifactId: text(vBody, "cleanedArtifactId"), environment: text(vBody, "environment") };
      if (text(vBody, "aggregatesArtifactId")) v.aggregatesArtifactId = text(vBody, "aggregatesArtifactId");
      if (text(vBody, "rejectedArtifactId")) v.rejectedArtifactId = text(vBody, "rejectedArtifactId");
      p.verification = v;
    }
    if (previousPackageId) p.previousPackageId = previousPackageId;
    return p;
  }

  function fill(p) {
    task.value = p.task ?? ""; expected.value = p.expectedOutcome ?? ""; subject.value = p.subject ?? "";
    mode.value = p.mode ?? "post_execution"; syncMode();
    criteria.reset(p.criteria?.length ? p.criteria : [undefined]);
    artifacts.reset(p.artifacts); claims.reset(p.claims); evidence.reset(p.evidence);
    limits.value = (p.limitations || []).join("\n");
    const v = p.verification;
    val(vOn, "vOn").checked = !!v; vBody.hidden = !v;
    for (const k of ["sourceArtifactId", "cleanedArtifactId", "aggregatesArtifactId", "rejectedArtifactId"]) val(vBody, k).value = v?.[k] ?? "";
    val(vBody, "environment").value = v?.environment ?? "local";
    previousPackageId = reviseId || p.previousPackageId || undefined;
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(collect(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: "femida-package.json" });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  importInput.addEventListener("change", async () => {
    const f = importInput.files?.[0];
    if (!f) return;
    clear(errorSlot);
    try { fill(JSON.parse(await f.text())); status.textContent = `Imported: ${f.name}`; }
    catch (e) { errorSlot.append(errorBox("Could not import JSON", [String(e.message || e)])); }
    importInput.value = "";
  });

  async function loadSample() {
    clear(errorSlot);
    try { fill(await api("GET", `/api/samples/${encodeURIComponent(sampleSel.value)}`)); status.textContent = "Sample loaded"; }
    catch (e) {
      errorSlot.append(errorBox(e.status === 404 ? "Samples are not available on this server" : "Could not load the sample", [e.message]));
    }
  }

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    clear(errorSlot);
    submit.disabled = true; status.textContent = "Submitting…";
    try {
      const body = collect();
      const stored = reviseId
        ? await api("POST", `/api/packages/${encodeURIComponent(reviseId)}/revisions`, body)
        : await api("POST", "/api/packages", body);
      location.hash = `#/packages/${encodeURIComponent(stored.packageId)}`;
    } catch (e) {
      const lines = e instanceof ApiError && e.problems.length ? e.problems.map((p) => `${p.path || "(package)"}: ${p.message}`) : [];
      const box = errorBox(e instanceof ApiError && e.code === "package_invalid" ? "The package failed validation" : "Could not save the package", lines.length ? lines : [e.message]);
      errorSlot.append(box);
      box.scrollIntoView({ block: "nearest" });
      status.textContent = "";
    } finally { submit.disabled = false; }
  });

  if (reviseId) {
    try { const p = await api("GET", `/api/packages/${encodeURIComponent(reviseId)}`); fill(p.content); previousPackageId = reviseId; }
    catch (e) { errorSlot.append(errorBox("Could not load the source package", [e.message])); }
  }
}
