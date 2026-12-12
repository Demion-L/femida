import { h, badge, kv, table, errorBox } from "./dom.js";
import { api, meta } from "./api.js";

const short = (s, n = 80) => (String(s).length > n ? String(s).slice(0, n) + "…" : String(s));
const when = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? String(iso) : d.toLocaleString("ru-RU"); };
const link = (hash, label) => h("a", { href: hash }, label);

export async function renderPackages(main) {
  main.append(h("h1", null, "Пакеты оценки"));
  const list = await api("GET", "/api/packages");
  if (!list.length) { main.append(h("p", { class: "empty" }, "Пакетов пока нет. "), link("#/new", "Создать первую оценку")); return; }
  list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  main.append(table(["Пакет", "Задача", "Создан", "Ревизия", "Checksum"],
    list.map((p) => [link(`#/packages/${encodeURIComponent(p.packageId)}`, p.packageId), short(p.task), when(p.createdAt),
      p.previousPackageId ? link(`#/packages/${encodeURIComponent(p.previousPackageId)}`, `← ${p.previousPackageId}`) : "—",
      h("code", null, p.checksum.slice(0, 12))], ), "Список пакетов"));
}

export async function renderPackage(main, id) {
  const [p, runs, m] = await Promise.all([api("GET", `/api/packages/${encodeURIComponent(id)}`), api("GET", `/api/runs?packageId=${encodeURIComponent(id)}`), meta()]);
  const c = p.content;
  main.append(h("h1", null, `Пакет ${p.packageId}`));
  main.append(h("div", { class: "card" }, kv([
    ["Checksum (sha256)", h("code", null, p.checksum)], ["Создан", when(p.createdAt)], ["Режим", badge(c.mode)],
    ["Ревизия пакета", p.previousPackageId ? link(`#/packages/${encodeURIComponent(p.previousPackageId)}`, p.previousPackageId) : "— (первая версия)"],
    ["Задача", c.task], ["Ожидаемый результат", c.expectedOutcome],
    ["Верификация", c.verification ? `${c.verification.scenario}, окружение ${c.verification.environment}` : "не запрашивается"]])));

  // start run
  const err = h("div", { "aria-live": "assertive" });
  const pp = h("input", { type: "text", id: "cfg-pp", placeholder: "по умолчанию" }), pm = h("input", { type: "text", id: "cfg-pm", placeholder: "по умолчанию" });
  const rp = h("input", { type: "text", id: "cfg-rp", placeholder: "по умолчанию" }), rm = h("input", { type: "text", id: "cfg-rm", placeholder: "по умолчанию" });
  const defaults = m.defaultModels;
  const start = h("button", { class: "primary", type: "button" }, "Запустить оценку");
  start.addEventListener("click", async () => {
    err.replaceChildren();
    start.disabled = true;
    try {
      const body = {};
      const vals = [pp, pm, rp, rm].map((i) => i.value.trim());
      if (vals.some(Boolean)) {
        if (!vals.every(Boolean)) throw new Error("Для своей конфигурации заполните все четыре поля (provider и model для Primary и Reviewer).");
        body.config = { primary: { provider: vals[0], model: vals[1] }, reviewer: { provider: vals[2], model: vals[3] } };
      }
      const run = await api("POST", `/api/packages/${encodeURIComponent(id)}/runs`, body, { "Idempotency-Key": crypto.randomUUID() });
      location.hash = `#/runs/${encodeURIComponent(run.runId)}`;
    } catch (e) { err.append(errorBox("Не удалось запустить оценку", [e.message])); }
    finally { start.disabled = false; }
  });
  const lab = (t, i) => h("div", { class: "field" }, h("label", { for: i.id }, t), i);
  main.append(h("h2", null, "Запуск"),
    h("details", null, h("summary", null, "Модели (необязательно)"),
      h("p", { class: "hint" }, defaults ? "Пустые поля — значения по умолчанию сервера." : "Пустые поля — конфигурация сервера. Для Reviewer нужна другая модель, чем для Primary."),
      h("div", { class: "grid" }, lab("Primary: provider", pp), lab("Primary: model", pm), lab("Reviewer: provider", rp), lab("Reviewer: model", rm))),
    err,
    h("div", { class: "btns" }, start, h("a", { class: "btn", href: `#/new?revise=${encodeURIComponent(id)}` }, "Создать ревизию")));

  main.append(h("h2", null, "Критерии"));
  main.append(table(["Id", "Заголовок", "Категория", "Обязательный", "Применим"],
    c.criteria.map((x) => [x.id, x.title, x.category, x.mandatory ? "да" : "нет", x.applicable ? "да" : `нет: ${x.notApplicableReason || ""}`]), "Критерии пакета"));
  main.append(h("h2", null, "Запуски этого пакета"));
  main.append(runsTable(runs));
}

export function runsTable(runs) {
  if (!runs.length) return h("p", { class: "empty" }, "Запусков нет.");
  runs = [...runs].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return table(["Запуск", "Пакет", "Состояние", "Результат", "Создан"],
    runs.map((r) => [link(`#/runs/${encodeURIComponent(r.runId)}`, r.runId), link(`#/packages/${encodeURIComponent(r.packageId)}`, r.packageId),
      badge(r.state), r.report ? badge(r.report.overall) : r.error ? h("span", null, "техническая ошибка: ", h("code", null, r.error.code)) : "—", when(r.createdAt)]), "Запуски");
}
