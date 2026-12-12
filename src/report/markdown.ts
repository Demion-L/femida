import type {
  CriterionVerdict, FinalReport, ModelIdentity, NormalizationNote, Observation, RunRecord, StoredPackage,
} from "../contracts/index.js";

/** Escape inline Markdown/HTML-significant characters. Newlines are flattened to spaces. */
export function esc(s: unknown): string {
  return String(s ?? "")
    .replace(/\r?\n|\r/g, " ")
    .replace(/[\\`*_{}[\]<>()#+!|~&]/g, (c) => `\\${c}`)
    .trim();
}

/** Table cell: escaped; empty becomes an em dash. */
function cell(s: unknown): string {
  const v = esc(s);
  return v === "" ? "—" : v;
}

/** Inline code span that survives any content. */
function code(s: unknown): string {
  const v = String(s ?? "").replace(/\r?\n|\r/g, " ");
  const longest = Math.max(0, ...[...v.matchAll(/`+/g)].map((m) => m[0].length));
  const f = "`".repeat(longest + 1);
  return `${f}${v.startsWith("`") || v.endsWith("`") ? ` ${v} ` : v}${f}`.replace(/\|/g, "\\|");
}

/** Multi-line quoted block with escaped content. */
function quote(s: unknown): string {
  const lines = String(s ?? "").split(/\r?\n/);
  return lines.map((l) => `> ${esc(l)}`.trimEnd()).join("\n");
}

function fenced(text: string, lang = ""): string {
  const longest = Math.max(2, ...[...text.matchAll(/`{3,}/g)].map((m) => m[0].length));
  const f = "`".repeat(longest + 1);
  return `${f}${lang}\n${text}\n${f}`;
}

function json(v: unknown): string {
  try { return JSON.stringify(v, null, 2) ?? "null"; } catch { return "[unserialisable]"; }
}

const CONCLUSION_RU: Record<string, string> = {
  pass: "pass (соответствует)",
  fail: "fail (не соответствует)",
  insufficient_evidence: "insufficient_evidence (недостаточно доказательств)",
  conflict: "conflict (противоречие)",
  pass_with_concerns: "pass_with_concerns (соответствует, но есть замечания)",
  unresolved_conflict: "unresolved_conflict (неразрешённое противоречие по обязательному критерию)",
};
const concl = (c: string | undefined) => (c ? code(c) : "—");

function model(m: ModelIdentity): string {
  return `${code(m.provider + "/" + m.model)} (canonical ${code(m.canonicalId)}, identity basis: ${esc(m.identityBasis)})`;
}

function normNotes(notes: NormalizationNote[]): string[] {
  if (notes.length === 0) return ["_Нет замечаний нормализации._", ""];
  const out = ["| Kind | Criterion | Detail |", "|---|---|---|"];
  for (const n of notes) out.push(`| ${cell(n.kind)} | ${cell(n.criterionId)} | ${cell(n.detail)} |`);
  out.push("");
  return out;
}

/** Builds a resolver describing what an evidence reference points to. */
function makeRefResolver(run: RunRecord, pkg: StoredPackage | null | undefined) {
  const obs = new Map<string, Observation>();
  for (const o of run.report?.observations ?? run.verifier?.observations ?? []) obs.set(o.id, o);
  return (ref: string): string => {
    const o = obs.get(ref);
    if (o) {
      return `${code(ref)} — независимое наблюдение FEMIDA: проверка ${code(o.check)}, статус ${code(o.status)}, происхождение установлено: ${esc(o.provenance.established)}`;
    }
    const c = pkg?.content;
    const ev = c?.evidence.find((e) => e.id === ref);
    if (ev) return `${code(ref)} — свидетельство из пакета (заявленное происхождение: ${esc(ev.claimedOrigin)}, НЕ подтверждено): ${esc(truncate(ev.description, 200))}`;
    const art = c?.artifacts.find((a) => a.id === ref);
    if (art) return `${code(ref)} — артефакт ${esc(art.name)} (роль ${esc(art.role)}, формат ${esc(art.format)})`;
    const cl = c?.claims.find((x) => x.id === ref);
    if (cl) return `${code(ref)} — утверждение агента (claim, не доказательство): ${esc(truncate(cl.text, 200))}`;
    if (ref.startsWith("obs:")) return `${code(ref)} — наблюдение не найдено среди результатов верификатора`;
    return `${code(ref)} — ссылку не удалось разрешить (пакет недоступен или идентификатор неизвестен)`;
  };
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + "…" : s;
}

export function renderReportMarkdown(run: RunRecord, pkg?: StoredPackage | null): string {
  const L: string[] = [];
  const report: FinalReport | null = run.report;
  const resolve = makeRefResolver(run, pkg);

  L.push(`# Отчёт FEMIDA об оценке — запуск ${esc(run.runId)}`, "");

  // ── Header ──
  L.push("## 1. Реквизиты", "");
  L.push(`- Run: ${code(run.runId)}`);
  L.push(`- Пакет: ${code(run.packageId)}, checksum (sha256 канонического JSON): ${code(run.packageChecksum)}`);
  if (pkg) {
    L.push(`- Режим оценки: ${code(pkg.content.mode)}${pkg.content.mode === "pre_execution" ? " (оценивается план; Verified Outcome не может быть pass)" : " (оценивается фактический результат)"}`);
    if (pkg.previousPackageId) L.push(`- Ревизия пакета ${code(pkg.previousPackageId)}`);
  } else if (report) {
    L.push(`- Режим оценки: ${code(report.mode)}`);
  }
  L.push(`- Состояние запуска: ${code(run.state)}; создан ${esc(run.createdAt)}, обновлён ${esc(run.updatedAt)}`);
  L.push(`- Primary (конфигурация): ${code(run.config.primary.provider + "/" + run.config.primary.model)}`);
  L.push(`- Reviewer (конфигурация): ${code(run.config.reviewer.provider + "/" + run.config.reviewer.model)}`);
  if (report) {
    L.push(`- Primary (фактическая идентичность): ${model(report.primaryModel)}`);
    L.push(`- Reviewer (фактическая идентичность): ${model(report.reviewerModel)}`);
    L.push(`- Отчёт сформирован: ${esc(report.generatedAt)}`);
  }
  L.push("");

  if (pkg) {
    L.push("### Предмет оценки", "");
    L.push("**Задача:**", "", quote(pkg.content.task), "");
    L.push("**Ожидаемый результат:**", "", quote(pkg.content.expectedOutcome), "");
  }

  // ── Technical error ──
  L.push("## 2. Технические ошибки (НЕ вердикт)", "");
  if (run.error) {
    L.push("> **Запуск завершился технической ошибкой. Это не оценка по существу: вердикта по критериям нет или он неполон.**", "");
    L.push(`- Код: ${code(run.error.code)}`);
    L.push(`- Стадия: ${code(run.error.stage)}`);
    L.push(`- Сообщение: ${esc(run.error.message)}`);
    L.push(`- Повторная попытка возможна: ${run.error.retryable ? "да" : "нет"}`, "");
  } else {
    L.push("Технических ошибок нет.", "");
  }

  // ── Overall ──
  L.push("## 3. Итоговый вердикт", "");
  if (report) {
    L.push(`**Overall: ${code(report.overall)}** — ${esc(CONCLUSION_RU[report.overall] ?? report.overall)}`, "");
    L.push("Основание (выводится детерминированно из обязательных критериев):", "", quote(report.overallBasis), "");
    L.push(`Политика финализации: ${code(report.policy.id + "/" + report.policy.version)} (вне LLM).`, "");
    L.push(`**Что оценивалось:** ${code(report.subjectKind)} — ${report.subjectKind === "intent_only" ? "только план/намерение" : "фактический результат"}.`);
    L.push(`**Фактический результат подтверждён FEMIDA:** ${report.outcome.confirmed ? "**да**" : "нет"}. ${esc(report.outcome.note)}`, "");
    if (report.outcome.scope.length) { L.push("Область подтверждения:", ""); for (const x of report.outcome.scope) L.push(`- ${esc(x)}`); L.push(""); }
    if (report.outcome.notCovered.length) { L.push("Не покрыто / ограничения подтверждения:", ""); for (const x of report.outcome.notCovered) L.push(`- ${esc(x)}`); L.push(""); }
    if (report.concerns.length) { L.push("Замечания (остаются видимыми):", ""); for (const x of report.concerns) L.push(`- ${esc(x)}`); L.push(""); }
    if (report.adjustments.length) {
      L.push("Корректировки Reviewer:", "", "| Criterion | Kind | From | To | Status | Решил | Причина |", "|---|---|---|---|---|---|---|");
      for (const a of report.adjustments) L.push(`| ${cell(a.criterionId)} | ${cell(a.kind)} | ${code(a.from)} | ${code(a.to)} | ${a.status === "applied" ? "**applied**" : "rejected"} | ${cell(a.decidedBy)} | ${cell(a.reason)} |`);
      L.push("");
    }
  } else {
    L.push("Итоговый вердикт отсутствует: запуск не завершён успешно.", "");
  }

  // ── Criteria ──
  L.push("## 4. Критерии", "");
  if (report) {
    const applicable = report.criteria.filter((c) => c.applicable);
    if (applicable.length === 0) L.push("_Применимых критериев нет._", "");
    else {
      L.push("| Criterion | Category | Mandatory | Primary | Final | Adjusted by reviewer | Rationale | Evidence refs | Missing evidence |");
      L.push("|---|---|---|---|---|---|---|---|---|");
      for (const c of applicable) {
        L.push(`| ${cell(c.criterionId)}: ${cell(c.title)} | ${cell(c.category)} | ${c.mandatory ? "да" : "нет"} | ${c.primaryConclusion ? code(c.primaryConclusion) : "—"} | ${c.finalConclusion ? code(c.finalConclusion) : "—"} | ${c.adjustedByReviewer ? "**да**" : "нет"} | ${cell(c.rationale)} | ${c.evidenceRefs.length ? c.evidenceRefs.map(code).join(", ") : "—"} | ${c.missingEvidence.length ? c.missingEvidence.map(esc).join("; ") : "—"} |`);
      }
      L.push("");
      L.push("### Разрешение ссылок на доказательства", "");
      for (const c of applicable) {
        if (c.evidenceRefs.length === 0) continue;
        L.push(`**${esc(c.criterionId)}**`, "");
        for (const r of c.evidenceRefs) L.push(`- ${resolve(r)}`);
        L.push("");
      }
    }
    const na = report.criteria.filter((c) => !c.applicable);
    L.push("### Неприменимые критерии", "");
    if (na.length === 0) L.push("_Нет._", "");
    else {
      L.push("Применимость определяется человеком при составлении пакета; модели её не меняют.", "");
      L.push("| Criterion | Category | Mandatory | Причина |", "|---|---|---|---|");
      for (const c of na) L.push(`| ${cell(c.criterionId)}: ${cell(c.title)} | ${cell(c.category)} | ${c.mandatory ? "да" : "нет"} | ${cell(c.notApplicableReason)} |`);
      L.push("");
    }
  } else {
    L.push("_Критерии не оценены (нет итогового отчёта)._", "");
  }

  // ── Observations ──
  const observations = report?.observations ?? run.verifier?.observations ?? [];
  L.push("## 5. Независимые наблюдения верификатора FEMIDA", "");
  if (run.verifier) {
    const v = run.verifier.verifier;
    L.push(`- Верификатор: ${code(v.name)} версия ${code(v.version)}, logicHash ${code(v.logicHash)}`);
    L.push(`- Runner: ${code(v.runner)}${v.runner === "local" ? " — **локальный дочерний процесс, НЕ песочница**" : ""}`);
    L.push(`- Время: ${esc(run.verifier.startedAt)} — ${esc(run.verifier.finishedAt)}`);
    L.push("- Условия выполнения:", "", fenced(json(v.conditions), "json"), "");
    if (run.verifier.cleanup) {
      const cl = run.verifier.cleanup;
      L.push(`- Очистка окружения: попытка ${cl.attempted ? "да" : "нет"}, результат ${cl.succeeded ? "успешно" : "**НЕ УДАЛАСЬ**"} — ${esc(cl.detail)}`, "");
    } else L.push("- Очистка окружения: не применима / не сообщена.", "");
  } else if (observations.length === 0) {
    L.push("Верификатор не запускался или не завершился (в пакете нет запроса verification либо запуск упал до проверки).", "");
  }
  for (const o of observations) {
    L.push(`### ${code(o.id)} — ${esc(o.check)}: ${code(o.status)}`, "");
    L.push(esc(o.rationale), "");
    L.push(`Происхождение: заявлено ${esc(o.provenance.claimed)}, установлено FEMIDA ${esc(o.provenance.established)}.`, "");
    if (o.inputs.length) {
      L.push("Проверенные материалы:", "");
      for (const i of o.inputs) L.push(`- ${code(i.artifactId)} sha256 ${code(i.sha256)}`);
      L.push("");
    }
    L.push("Детали:", "", fenced(json(o.details), "json"), "");
  }

  // ── Provenance ──
  L.push("## 6. Происхождение доказательств: заявлено и установлено", "");
  L.push("«Заявлено» — то, что указал автор пакета; оно **не доказывает** независимость. «Установлено» выставляет только доверенный код FEMIDA (`femida_verifier` — только для наблюдений `obs:*`).", "");
  if (report && report.evidenceProvenance.length) {
    L.push("| Evidence | Claimed (заявлено) | Established (установлено FEMIDA) |", "|---|---|---|");
    for (const p of report.evidenceProvenance) L.push(`| ${cell(p.id)} | ${cell(p.claimed)} | ${cell(p.established)} |`);
    L.push("");
  } else L.push("_Данных о происхождении нет._", "");

  // ── Primary ──
  L.push("## 7. Primary Evaluator", "");
  if (run.primary) {
    L.push(`Модель: ${model(run.primary.model)}; попыток: ${run.primary.attempts}`, "");
    const rows: CriterionVerdict[] = run.primary.verdicts;
    if (rows.length) {
      L.push("| Criterion | Conclusion | Rationale | Evidence refs | Missing evidence |", "|---|---|---|---|---|");
      for (const v of rows) L.push(`| ${cell(v.criterionId)} | ${code(v.conclusion)} | ${cell(v.rationale)} | ${v.evidenceRefs.length ? v.evidenceRefs.map(code).join(", ") : "—"} | ${v.missingEvidence.length ? v.missingEvidence.map(esc).join("; ") : "—"} |`);
      L.push("");
    }
    L.push("Нормализация вывода Primary (FEMIDA исправила/отклонила часть ответа модели):", "");
    L.push(...normNotes(run.primary.normalization));
  } else L.push("_Primary не выполнялся._", "");

  // ── Reviewer ──
  L.push("## 8. Reviewer", "");
  if (run.review) {
    const r = run.review;
    L.push(`Модель: ${model(r.model)}; попыток: ${r.attempts}`, "");
    L.push(`Решение: ${code(r.decision)}`, "");
    if (r.summary) L.push(quote(r.summary), "");
    L.push("### Принятые корректировки", "");
    if (r.accepted.length === 0) L.push("_Нет._", "");
    for (const a of r.accepted) {
      L.push(`- **${esc(a.criterionId)}**: ${code(a.originalConclusion)} → ${code(a.proposedConclusion)} (${esc(a.kind)}). ${esc(a.rationale)}`);
      for (const ref of a.evidenceRefs) L.push(`  - ${resolve(ref)}`);
      if (a.missingEvidence.length) L.push(`  - Не хватает: ${a.missingEvidence.map(esc).join("; ")}`);
    }
    L.push("", "### Отклонённые корректировки", "");
    if (r.rejected.length === 0) L.push("_Нет._", "");
    for (const x of r.rejected) {
      const a = x.adjustment;
      L.push(`- **${esc(a.criterionId)}**: ${code(a.originalConclusion)} → ${code(a.proposedConclusion)} (${esc(a.kind)}) — **отклонено**: ${esc(x.reason)}. Предложенное обоснование: ${esc(a.rationale)}`);
    }
    L.push("", "Нормализация вывода Reviewer:", "");
    L.push(...normNotes(r.normalization));
  } else L.push("_Reviewer не выполнялся._", "");

  // ── Primary NA from model normalisation ──
  if (run.primary && run.primary.notApplicable.length) {
    L.push("### Неприменимые критерии (по записи Primary)", "");
    for (const n of run.primary.notApplicable) L.push(`- ${code(n.criterionId)}: ${esc(n.reason)}`);
    L.push("");
  }

  // ── Limitations ──
  L.push("## 9. Ограничения", "");
  const lims = [...(report?.limitations ?? pkg?.content.limitations ?? [])];
  if (lims.length === 0) L.push("_Ограничения не заявлены._", "");
  for (const l of lims) L.push(`- ${esc(l)}`);
  L.push("", "Общие оговорки: оценка моделей вероятностна; независимость Primary и Reviewer проверяется по канонической идентичности модели; FEMIDA не выполняет код из пакета; режим `local` не является песочницей.", "");

  // ── Events ──
  L.push("## 10. Журнал запуска", "");
  if (run.events.length === 0) L.push("_Пусто._", "");
  for (const e of run.events) L.push(`- ${esc(e.at)} — ${esc(e.kind)}`);
  L.push("");
  return L.join("\n");
}
