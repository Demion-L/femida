import { h, badge, kv, table, jsonBlock, errorBox, announce } from "./dom.js";
import { api, download } from "./api.js";
import { runsTable } from "./packages.js";

const when = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? String(iso) : d.toLocaleString("ru-RU"); };
const STEPS = [["queued", "В очереди"], ["verifying", "Верификация"], ["primary_evaluating", "Primary"], ["reviewing", "Reviewer"], ["completed", "Завершено"]];

export async function renderRuns(main) {
  main.append(h("h1", null, "История запусков"));
  main.append(runsTable(await api("GET", "/api/runs")));
}

function stepper(run) {
  const failed = run.state === "failed";
  const at = failed ? STEPS.findIndex(([s]) => s === run.error?.stage) : STEPS.findIndex(([s]) => s === run.state);
  return h("ol", { class: "stepper", "aria-label": "Ход выполнения" }, STEPS.map(([s, label], i) => {
    let cls = "", note = "";
    if (failed) { if (i < at) { cls = "done"; note = "готово"; } else if (i === at) { cls = "error"; note = "ошибка на этой стадии"; } else note = "не выполнялось"; }
    else if (run.state === "completed") { cls = "done"; note = "готово"; }
    else if (i < at) { cls = "done"; note = "готово"; } else if (i === at) { cls = "current"; note = "выполняется"; }
    return h("li", { class: cls, ...(cls === "current" ? { "aria-current": "step" } : {}) }, label, h("span", { class: "state-note" }, note));
  }));
}

/** Scrolls to and focuses the element behind an evidence reference. */
function jump(ref) {
  const el = document.getElementById(`ref-${ref}`);
  if (!el) return false;
  if (el.tagName === "DETAILS") el.open = true;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.setAttribute("tabindex", "-1"); el.focus({ preventScroll: true });
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
  return true;
}
function refs(list, known) {
  if (!list || !list.length) return "—";
  const wrap = h("span");
  list.forEach((r, i) => {
    if (i) wrap.append(", ");
    wrap.append(known(r) ? h("button", { type: "button", class: "link", onclick: () => jump(r), "aria-label": `Перейти к ${r}` }, r) : h("code", { title: "Ссылка не найдена на странице" }, r));
  });
  return wrap;
}
const list = (a) => (a && a.length ? h("ul", null, a.map((x) => h("li", null, x))) : "—");

function observationsSection(obs) {
  const box = h("div");
  if (!obs.length) return h("p", { class: "hint" }, "Независимых наблюдений нет (верификация не запрашивалась или не завершилась).");
  for (const o of obs) {
    box.append(h("details", { id: `ref-${o.id}`, class: "card", open: o.status !== "confirmed_ok" },
      h("summary", null, h("code", null, o.id), " ", badge(o.status)),
      h("p", null, o.rationale),
      kv([["Проверка", o.check], ["Происхождение", `заявлено: ${o.provenance.claimed}; установлено FEMIDA: ${o.provenance.established}`],
        ["Проверенные материалы", o.inputs.length ? h("ul", null, o.inputs.map((i) => h("li", null, `${i.artifactId} · sha256 `, h("code", null, i.sha256)))) : "—"]]),
      h("details", null, h("summary", null, "Детали"), jsonBlock(o.details))));
  }
  return box;
}

function packageMaterials(pkg) {
  if (!pkg) return null;
  const c = pkg.content, box = h("div");
  const item = (id, title, body) => h("details", { id: `ref-${id}`, class: "card" }, h("summary", null, h("code", null, id), " — ", title), body);
  c.evidence.forEach((e) => box.append(item(e.id, "свидетельство", h("div", null, h("p", null, e.description),
    h("p", { class: "hint" }, `Заявленное происхождение: ${e.claimedOrigin}. Это не доказывает независимость; FEMIDA не подтвердила происхождение.`)))));
  c.claims.forEach((x) => box.append(item(x.id, "утверждение агента (не доказательство)", h("p", null, x.text))));
  c.artifacts.forEach((a) => box.append(item(a.id, `артефакт ${a.name}`, kv([["Роль", a.role], ["Формат", a.format], ["Размер", `${a.content.length} символов`]]))));
  return box;
}

function criteriaSection(report, known) {
  const app = report.criteria.filter((c) => c.applicable), na = report.criteria.filter((c) => !c.applicable);
  const box = h("div");
  box.append(table(["Критерий", "Категория", "Обяз.", "Primary", "Итог", "Корректировка Reviewer", "Обоснование", "Ссылки на доказательства", "Чего не хватает"],
    app.map((c) => [h("span", null, h("code", null, c.criterionId), " ", c.title), c.category, c.mandatory ? "да" : "нет",
      c.primaryConclusion ? badge(c.primaryConclusion) : "—", c.finalConclusion ? badge(c.finalConclusion) : "—", c.adjustedByReviewer ? "да" : "нет",
      c.rationale || "—", refs(c.evidenceRefs, known), list(c.missingEvidence)]), "Итоговые решения по применимым критериям"));
  if (na.length) box.append(table(["Критерий", "Категория", "Причина неприменимости"], na.map((c) => [h("span", null, h("code", null, c.criterionId), " ", c.title), c.category, c.notApplicableReason || "—"]), "Неприменимые критерии"));
  return box;
}

function reviewSection(review) {
  if (!review) return h("p", { class: "hint" }, "Reviewer не выполнялся.");
  const box = h("div");
  box.append(kv([["Модель", `${review.model.provider}/${review.model.model} (canonical ${review.model.canonicalId}, ${review.model.identityBasis})`],
    ["Решение", badge(review.decision)], ["Резюме", review.summary || "—"], ["Попыток", String(review.attempts)]]));
  const adj = (a) => [a.criterionId, a.kind, `${a.originalConclusion} → ${a.proposedConclusion}`, a.rationale, a.evidenceRefs.join(", ") || "—"];
  const H = ["Критерий", "Вид", "Изменение", "Обоснование", "Ссылки"];
  box.append(h("h3", null, "Принятые корректировки"), review.accepted.length ? table(H, review.accepted.map(adj), "Принятые") : h("p", { class: "hint" }, "Нет."));
  box.append(h("h3", null, "Отклонённые корректировки"), review.rejected.length ? table([...H, "Причина отклонения"], review.rejected.map((r) => [...adj(r.adjustment), r.reason]), "Отклонённые") : h("p", { class: "hint" }, "Нет."));
  if (review.normalization.length) box.append(h("h3", null, "Нормализация ответа Reviewer"), table(["Вид", "Критерий", "Деталь"], review.normalization.map((n) => [n.kind, n.criterionId || "—", n.detail]), "Нормализация"));
  return box;
}

function render(container, run, pkg) {
  container.replaceChildren();
  container.append(h("h1", null, `Запуск ${run.runId}`));
  container.append(h("div", { class: "card" }, kv([
    ["Пакет", h("a", { href: `#/packages/${encodeURIComponent(run.packageId)}` }, run.packageId)], ["Checksum пакета", h("code", null, run.packageChecksum)],
    ["Состояние", badge(run.state)], ["Primary (конфиг)", `${run.config.primary.provider}/${run.config.primary.model}`],
    ["Reviewer (конфиг)", `${run.config.reviewer.provider}/${run.config.reviewer.model}`], ["Создан", when(run.createdAt)], ["Обновлён", when(run.updatedAt)]])));
  container.append(stepper(run));

  if (run.error) {
    container.append(h("div", { class: "alert error", role: "alert" }, h("strong", null, "Техническая ошибка (это НЕ вердикт по существу)"),
      kv([["Код", h("code", null, run.error.code)], ["Стадия", run.error.stage], ["Сообщение", run.error.message], ["Можно повторить", run.error.retryable ? "да" : "нет"]])));
  } else if (run.state !== "completed") {
    container.append(h("p", { class: "notice" }, "Выполняется… страница обновляется автоматически."));
  }

  // anchors for refs must exist before building criteria
  const obs = run.report?.observations ?? run.verifier?.observations ?? [];
  const obsSec = observationsSection(obs), matSec = packageMaterials(pkg);
  const knownIds = new Set([...obs.map((o) => o.id), ...(pkg ? [...pkg.content.evidence, ...pkg.content.claims, ...pkg.content.artifacts].map((x) => x.id) : [])]);
  const isKnown = (r) => knownIds.has(r);

  if (run.report) {
    const rep = run.report;
    container.append(h("h2", null, "Итоговый отчёт"),
      h("div", { class: "card" }, h("div", { class: "verdict" }, "Итог: ", badge(rep.overall)), h("p", null, rep.overallBasis),
        kv([["Что оценивалось", rep.subjectKind === "intent_only" ? "intent_only — только план/намерение" : "actual_result — фактический результат"],
          ["Результат подтверждён FEMIDA", rep.outcome.confirmed ? "да" : "нет"], ["Пояснение", rep.outcome.note],
          ["Область подтверждения", rep.outcome.scope.length ? list(rep.outcome.scope) : "—"], ["Не покрыто", rep.outcome.notCovered.length ? list(rep.outcome.notCovered) : "—"],
          ["Политика", `${rep.policy.id}/${rep.policy.version} (вне LLM)`]]),
        rep.concerns.length ? h("div", null, h("h3", null, "Замечания"), list(rep.concerns)) : "",
        rep.adjustments.length ? table(["Критерий", "Вид", "Было", "Предложено", "Статус", "Причина"], rep.adjustments.map((a) => [h("code", null, a.criterionId), a.kind, badge(a.from), badge(a.to), a.status, a.reason]), "Корректировки Reviewer") : "",
        h("div", { class: "btns" },
          h("button", { type: "button", onclick: () => dl(`/api/runs/${encodeURIComponent(run.runId)}/report.md`, `femida-report-${run.runId}.md`) }, "Скачать Markdown"),
          h("button", { type: "button", onclick: () => dl(`/api/runs/${encodeURIComponent(run.runId)}/report.json`, `femida-report-${run.runId}.json`) }, "Скачать JSON"))),
      criteriaSection(rep, isKnown));
    container.append(h("h3", null, "Происхождение доказательств"),
      h("p", { class: "hint" }, "Заявлено — то, что указал автор пакета; оно не доказывает независимость. Установлено — только то, что подтвердил доверенный код FEMIDA."),
      table(["Источник", "Заявлено", "Установлено FEMIDA"], rep.evidenceProvenance.map((p) => [h("code", null, p.id), p.claimed, p.established]), "Происхождение"));
    if (rep.limitations.length) container.append(h("h3", null, "Ограничения"), list(rep.limitations));
  }

  container.append(h("h2", null, "Независимые наблюдения верификатора"));
  if (run.verifier) {
    const v = run.verifier.verifier;
    container.append(kv([["Верификатор", `${v.name} ${v.version}`], ["logicHash", h("code", null, v.logicHash)], ["Runner", v.runner === "local" ? "local — локальный процесс, НЕ песочница" : v.runner],
      ["Условия", jsonBlock(v.conditions)], ["Очистка", run.verifier.cleanup ? `${run.verifier.cleanup.succeeded ? "успешно" : "НЕ УДАЛАСЬ"}: ${run.verifier.cleanup.detail}` : "не применима"]]));
  }
  container.append(obsSec);

  container.append(h("h2", null, "Primary Evaluator"));
  if (run.primary) {
    const p = run.primary;
    container.append(kv([["Модель", `${p.model.provider}/${p.model.model} (canonical ${p.model.canonicalId})`], ["Попыток", String(p.attempts)]]),
      table(["Критерий", "Вывод", "Обоснование", "Ссылки", "Чего не хватает"], p.verdicts.map((v) => [h("code", null, v.criterionId), badge(v.conclusion), v.rationale, refs(v.evidenceRefs, isKnown), list(v.missingEvidence)]), "Вердикты Primary"));
    if (p.notApplicable.length) container.append(h("p", { class: "hint" }, "Неприменимые: " + p.notApplicable.map((n) => `${n.criterionId} (${n.reason})`).join("; ")));
    if (p.normalization.length) container.append(h("h3", null, "Нормализация ответа Primary"), table(["Вид", "Критерий", "Деталь"], p.normalization.map((n) => [n.kind, n.criterionId || "—", n.detail]), "Нормализация"));
    container.append(h("details", null, h("summary", null, "Сырой ответ модели"), h("pre", null, p.rawResponse)));
  } else container.append(h("p", { class: "hint" }, "Primary ещё не выполнялся."));

  container.append(h("h2", null, "Reviewer"), reviewSection(run.review));
  if (matSec) container.append(h("h2", null, "Материалы пакета"), matSec);
  container.append(h("h2", null, "Журнал"), run.events.length ? h("ul", null, run.events.map((e) => h("li", null, `${when(e.at)} — ${e.kind}`))) : h("p", { class: "hint" }, "Пусто."));

  function dl(path, name) { download(path, name).catch((e) => container.prepend(errorBox("Не удалось скачать отчёт", [e.message]))); }
}

export async function renderRun(main, id) {
  const container = h("div"); main.append(container);
  let pkg = null, stopped = false, timer = null, lastKey = "";
  async function tick() {
    try {
      const run = await api("GET", `/api/runs/${encodeURIComponent(id)}`);
      if (!pkg) { try { pkg = await api("GET", `/api/packages/${encodeURIComponent(run.packageId)}`); } catch { /* optional */ } }
      const key = `${run.state}|${run.updatedAt}|${run.events.length}`;
      if (key !== lastKey) { lastKey = key; render(container, run, pkg); announce(`Состояние запуска: ${run.state}`); }
      if (run.state === "completed" || run.state === "failed") return;
    } catch (e) {
      container.replaceChildren(errorBox(e.status === 404 ? "Запуск не найден" : "Не удалось получить состояние запуска", [e.message]));
      if (e.status === 404) return;
    }
    if (!stopped) timer = setTimeout(tick, 1500);
  }
  await tick();
  return () => { stopped = true; clearTimeout(timer); };
}
