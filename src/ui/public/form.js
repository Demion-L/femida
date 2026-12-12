import { h, clear, errorBox, announce } from "./dom.js";
import { api, meta, ApiError } from "./api.js";

const LABELS = {
  agent_report: "Отчёт самого агента", human: "Человек", third_party: "Третья сторона", tool_output: "Вывод инструмента", unspecified: "Не указано",
  source_data: "Исходные данные", cleaned_result: "Очищенный результат", aggregates: "Агрегаты", rejected_report: "Отчёт об отклонённых строках", other: "Другое",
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
  const remove = h("button", { type: "button", class: "danger", "aria-label": `Удалить: ${title}`, onclick: () => { row.remove(); announce("Элемент удалён"); } }, "Удалить");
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

  main.append(h("h1", null, reviseId ? "Новая ревизия пакета" : "Новая оценка"));
  const errorSlot = h("div", { "aria-live": "assertive" });
  const form = h("form", { novalidate: true, "aria-describedby": "form-intro" });
  main.append(h("p", { id: "form-intro", class: "hint" }, "Опишите задачу, критерии и материалы. FEMIDA независимо проверяет результат и не выполняет присланный код."), errorSlot, form);

  // ── basics ──
  const task = area("task"), expected = area("expectedOutcome"), subject = area("subject");
  const mode = select("mode", [["post_execution", "post_execution — оценка фактического результата"], ["pre_execution", "pre_execution — оценка плана до выполнения"]]);
  const modeHint = h("p", { class: "hint" }, "");
  const syncMode = () => { modeHint.textContent = mode.value === "pre_execution" ? "До выполнения нельзя подтвердить результат: критерий категории Verified Outcome не может получить pass." : "Результат уже получен; верификатор FEMIDA может его проверить независимо."; };
  mode.addEventListener("change", syncMode); syncMode();
  form.append(h("fieldset", null, h("legend", null, "Основное"),
    field("Задача", task), field("Ожидаемый результат", expected),
    field("Режим оценки", mode, null), modeHint,
    field("Предмет оценки (план или описание фактического результата)", subject)));

  // ── criteria ──
  const criteria = listSection("Критерии", "Применимость критерия определяет человек. Если критерий неприменим, укажите причину.", "Добавить критерий", (c, container) => {
    c = c || { id: `c${container.children.length + 1}`, title: "", description: "", category: categories[0], mandatory: true, applicable: true, linkedChecks: [] };
    const reason = textInput("notApplicableReason", c.notApplicableReason);
    const reasonField = field("Причина неприменимости (обязательна)", reason);
    const appl = checkbox("applicable", "Применим", c.applicable);
    const sync = () => { reasonField.hidden = val(appl, "applicable").checked; };
    val(appl, "applicable").addEventListener("change", sync);
    const links = h("div", { role: "group", "aria-label": "Связанные проверки верификатора" },
      checkIds.map((id) => { const cb = checkbox(`link:${id}`, id, (c.linkedChecks || []).includes(id)); return cb; }));
    const body = h("div", null,
      h("div", { class: "grid" }, field("Идентификатор", textInput("id", c.id)), field("Заголовок", textInput("title", c.title)),
        field("Категория", select("category", categories.map((x) => [x, x]), c.category))),
      field("Описание", area("description", c.description)),
      h("div", { class: "grid" }, checkbox("mandatory", "Обязательный (влияет на итоговый вердикт)", c.mandatory), appl), reasonField,
      h("div", { class: "field" }, h("span", { class: "lbl" }, "Связанные проверки FEMIDA (необязательно)"), links));
    const row = rowShell(c.title || "Критерий", container, body);
    sync();
    return row;
  }, [undefined]);
  form.append(criteria.fs);

  // ── artifacts ──
  const artifacts = listSection("Артефакты", "Файлы читаются в браузере как текст (UTF-8) и отправляются в составе пакета. Максимум 5 МиБ на артефакт.", "Добавить артефакт", (a, container) => {
    a = a || { id: `a${container.children.length + 1}`, name: "", role: "source_data", format: "csv", content: "" };
    const content = area("content", a.content, "code");
    const fileInput = h("input", { type: "file", "aria-label": "Загрузить файл с содержимым артефакта" });
    fileInput.addEventListener("change", async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      if (f.size > 5 * 1024 * 1024) { alert("Файл больше 5 МиБ"); return; }
      content.value = await f.text();
      const row = fileInput.closest(".row");
      if (!text(row, "name")) val(row, "name").value = f.name;
      const ext = f.name.split(".").pop().toLowerCase();
      if (["csv", "json"].includes(ext)) val(row, "format").value = ext;
      announce(`Файл ${f.name} загружен`);
    });
    return rowShell(a.name || "Артефакт", container, h("div", null,
      h("div", { class: "grid" }, field("Идентификатор", textInput("id", a.id)), field("Имя", textInput("name", a.name)),
        field("Роль", select("role", Object.keys(LABELS).filter((k) => m.artifactRoles.includes(k)).map((k) => [k, `${LABELS[k]} (${k})`]), a.role)),
        field("Формат", select("format", [["csv", "csv"], ["json", "json"], ["text", "text"]], a.format))),
      h("div", { class: "field" }, h("span", { class: "lbl" }, "Файл"), fileInput),
      field("Содержимое (вставьте или загрузите файл)", content)));
  }, []);
  form.append(artifacts.fs);

  // ── claims ──
  const claims = listSection("Утверждения (claims)", "То, что заявил агент. Это не доказательства.", "Добавить утверждение", (c, container) => {
    c = c || { id: `cl${container.children.length + 1}`, text: "", evidenceRefs: [] };
    return rowShell(c.id, container, h("div", null,
      h("div", { class: "grid" }, field("Идентификатор", textInput("id", c.id)),
        field("Ссылки на свидетельства (id через запятую)", textInput("evidenceRefs", (c.evidenceRefs || []).join(", ")))),
      field("Текст", area("text", c.text))));
  }, []);
  form.append(claims.fs);

  // ── evidence ──
  const evidence = listSection("Свидетельства (evidence)", "«Заявленное происхождение» — это лишь ваше утверждение. Оно НЕ доказывает независимость: FEMIDA считает такое свидетельство неподтверждённым. Подтверждённым считается только вывод верификатора FEMIDA.", "Добавить свидетельство", (e, container) => {
    e = e || { id: `ev${container.children.length + 1}`, description: "", claimedOrigin: "unspecified" };
    return rowShell(e.id, container, h("div", null,
      h("div", { class: "grid" }, field("Идентификатор", textInput("id", e.id)),
        field("Заявленное происхождение (не доказывает независимость)", select("claimedOrigin", m.claimedOrigins.map((k) => [k, `${LABELS[k]} (${k})`]), e.claimedOrigin)),
        field("Артефакт (id, необязательно)", textInput("artifactId", e.artifactId))),
      field("Описание", area("description", e.description)),
      field("Содержимое (необязательно)", area("content", e.content, "code"))));
  }, []);
  form.append(evidence.fs);

  // ── limitations ──
  const limits = area("limitations");
  form.append(h("fieldset", null, h("legend", null, "Ограничения"), field("Известные ограничения (по одному в строке)", limits)));

  // ── verification ──
  const vOn = checkbox("vOn", "Запустить независимый верификатор FEMIDA (сценарий orders_cleanup_v1)", false);
  const vBody = h("div", { hidden: true },
    h("div", { class: "grid" },
      field("Артефакт исходных данных (id)", textInput("sourceArtifactId")),
      field("Артефакт очищенного результата (id)", textInput("cleanedArtifactId")),
      field("Артефакт агрегатов (id, необязательно)", textInput("aggregatesArtifactId")),
      field("Артефакт отчёта об отклонённых (id, необязательно)", textInput("rejectedArtifactId"))),
    field("Окружение выполнения", select("environment", [["local", "local — локальный процесс"], ["sandcovery", "sandcovery — изолированное окружение"]], "local")),
    h("p", { class: "notice warn" }, "Честное предупреждение: окружение local — это доверенная логика FEMIDA в дочернем процессе, а НЕ песочница. Код из пакета не исполняется ни в одном режиме. Если sandcovery недоступно, запуск завершится ошибкой, а не переключится на local."));
  val(vOn, "vOn").addEventListener("change", () => { vBody.hidden = !val(vOn, "vOn").checked; });
  form.append(h("fieldset", null, h("legend", null, "Запрос верификации"), vOn, vBody));

  // ── actions ──
  const status = h("span", { class: "hint", role: "status" });
  const submit = h("button", { type: "submit", class: "primary" }, reviseId ? "Сохранить ревизию" : "Сохранить пакет");
  const sampleSel = select("sample", [["correct","Образец: корректный результат"],["lossy","Дефект: потеряны заказы"],["dup_kept","Дефект: дубликаты оставлены"],["id_collapsed","Дефект: записи с одним ID схлопнуты"],["bad_totals","Дефект: неверные итоги"],["unreported_rejects","Дефект: отклонённые не отражены"],["invented","Дефект: добавлены записи"],["insufficient","Недостаточно: нет артефактов"],["plan","Оценка плана (pre_execution)"]], "correct");
  sampleSel.setAttribute("aria-label", "Вариант образца");
  const importInput = h("input", { type: "file", accept: "application/json,.json", "aria-label": "Импорт пакета из JSON", hidden: true });
  form.append(h("div", { class: "btns" }, submit,
    sampleSel, h("button", { type: "button", id: "load-sample", onclick: loadSample }, "Загрузить образец"),
    h("button", { type: "button", onclick: () => importInput.click() }, "Импорт JSON"), importInput,
    h("button", { type: "button", onclick: exportJson }, "Экспорт JSON"), status));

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
    try { fill(JSON.parse(await f.text())); status.textContent = `Импортировано: ${f.name}`; }
    catch (e) { errorSlot.append(errorBox("Не удалось импортировать JSON", [String(e.message || e)])); }
    importInput.value = "";
  });

  async function loadSample() {
    clear(errorSlot);
    try { fill(await api("GET", `/api/samples/${encodeURIComponent(sampleSel.value)}`)); status.textContent = "Образец загружен"; }
    catch (e) {
      errorSlot.append(errorBox(e.status === 404 ? "Образцы недоступны на этом сервере" : "Не удалось загрузить образец", [e.message]));
    }
  }

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    clear(errorSlot);
    submit.disabled = true; status.textContent = "Отправка…";
    try {
      const body = collect();
      const stored = reviseId
        ? await api("POST", `/api/packages/${encodeURIComponent(reviseId)}/revisions`, body)
        : await api("POST", "/api/packages", body);
      location.hash = `#/packages/${encodeURIComponent(stored.packageId)}`;
    } catch (e) {
      const lines = e instanceof ApiError && e.problems.length ? e.problems.map((p) => `${p.path || "(пакет)"}: ${p.message}`) : [];
      const box = errorBox(e instanceof ApiError && e.code === "package_invalid" ? "Пакет не прошёл проверку" : "Не удалось сохранить пакет", lines.length ? lines : [e.message]);
      errorSlot.append(box);
      box.scrollIntoView({ block: "nearest" });
      status.textContent = "";
    } finally { submit.disabled = false; }
  });

  if (reviseId) {
    try { const p = await api("GET", `/api/packages/${encodeURIComponent(reviseId)}`); fill(p.content); previousPackageId = reviseId; }
    catch (e) { errorSlot.append(errorBox("Не удалось загрузить исходный пакет", [e.message])); }
  }
}
