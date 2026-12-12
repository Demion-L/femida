import { parseCsv } from "./csv.js";
import { NumLit, parseJson } from "./json.js";

export type Fields = Record<string, string>;
export interface RawRow {
  /** 1-based data-row index (CSV header excluded; JSON array index + 1). */
  index: number;
  /** Trimmed string values, or null when the row is structurally unusable. */
  fields: Fields | null;
  problem?: string;
}
export type TableResult =
  | { ok: true; columns: string[] | null; rows: RawRow[] }
  | { ok: false; error: string };

function newFields(): Fields {
  return Object.create(null) as Fields;
}

export function loadTable(format: string, content: string): TableResult {
  if (format === "csv") return loadCsv(content);
  if (format === "json") return loadJson(content);
  return { ok: false, error: `unsupported artifact format '${format}' (expected csv or json)` };
}

function loadCsv(content: string): TableResult {
  const p = parseCsv(content);
  if (!p.ok) return { ok: false, error: `CSV parse error: ${p.error}` };
  const first = p.records[0];
  if (!first) return { ok: false, error: "CSV is empty (no header row)" };
  const columns = first.map((h) => h.trim());
  const seen = new Set<string>();
  for (const c of columns) {
    if (c === "") return { ok: false, error: "CSV header contains an empty column name" };
    if (seen.has(c)) return { ok: false, error: `CSV header contains duplicate column '${c}'` };
    seen.add(c);
  }
  const rows: RawRow[] = [];
  for (let r = 1; r < p.records.length; r++) {
    const rec = p.records[r]!;
    if (rec.length !== columns.length) {
      rows.push({ index: r, fields: null, problem: `wrong_column_count (expected ${columns.length}, got ${rec.length})` });
      continue;
    }
    const f = newFields();
    for (let c = 0; c < columns.length; c++) f[columns[c]!] = rec[c]!.trim();
    rows.push({ index: r, fields: f });
  }
  return { ok: true, columns, rows };
}

function loadJson(content: string): TableResult {
  const p = parseJson(content);
  if (!p.ok) return { ok: false, error: `JSON parse error: ${p.error}` };
  if (!Array.isArray(p.value)) return { ok: false, error: "JSON top level must be an array of flat objects" };
  const rows: RawRow[] = [];
  p.value.forEach((el, idx) => {
    const index = idx + 1;
    if (!(el instanceof Map)) { rows.push({ index, fields: null, problem: "not_an_object" }); return; }
    const f = newFields();
    for (const [k, v] of el) {
      if (typeof v === "string") f[k.trim()] = v.trim();
      else if (v instanceof NumLit) f[k.trim()] = v.text;
      else { rows.push({ index, fields: null, problem: `unsupported_value_type for '${k}'` }); return; }
    }
    rows.push({ index, fields: f });
  });
  return { ok: true, columns: null, rows };
}
